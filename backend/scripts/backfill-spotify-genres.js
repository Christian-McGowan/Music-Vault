const path = require("node:path");
const mysql = require("mysql2/promise");

require("dotenv").config({
    path: path.resolve(__dirname, "../.env"),
});

const {
    createGenreEnrichmentService,
    isGenreEnrichmentEnabled,
    normalizeGenres,
} = require(
    "../src/services/genreEnrichmentService"
);


// --------------------------------------------------
// Offline enrichment configuration
// --------------------------------------------------

const REQUEST_INTERVAL_MS = 3000;
const REQUEST_TIMEOUT_MS = 15000;

const MIN_COOLDOWN_MS = 60000;

const DEFAULT_BATCH_SIZE = 5;
const MAX_BATCH_SIZE = 100;


// --------------------------------------------------
// Command-line argument handling
// --------------------------------------------------

function parseArguments(args) {
    const options = {
        apply: false,
        dryRun: false,
        limit: DEFAULT_BATCH_SIZE,
        afterId: 0,
    };

    for (const arg of args) {
        if (arg === "--apply") {
            options.apply = true;

        } else if (arg === "--dry-run") {
            options.dryRun = true;

        } else if (arg.startsWith("--limit=")) {
            const value = Number(
                arg.split("=")[1]
            );

            if (
                !Number.isSafeInteger(value) ||
                value < 1 ||
                value > MAX_BATCH_SIZE
            ) {
                throw new Error(
                    `Batch size must be between 1 ` +
                    `and ${MAX_BATCH_SIZE}.`
                );
            }

            options.limit = value;

        } else if (arg.startsWith("--after-id=")) {
            const value = Number(
                arg.split("=")[1]
            );

            if (
                !Number.isSafeInteger(value) ||
                value < 0
            ) {
                throw new Error(
                    "Invalid --after-id value."
                );
            }

            options.afterId = value;

        } else {
            throw new Error(
                `Unknown argument: ${arg}`
            );
        }
    }

    if (options.apply && options.dryRun) {
        throw new Error(
            "Use either --apply or --dry-run, not both."
        );
    }

    return options;
}


// --------------------------------------------------
// Retry-After handling
// --------------------------------------------------

function getCooldownMilliseconds(retryAfter) {
    if (
        typeof retryAfter !== "string" ||
        !retryAfter.trim()
    ) {
        return MIN_COOLDOWN_MS;
    }

    const seconds = Number(retryAfter);

    if (
        Number.isFinite(seconds) &&
        seconds >= 0
    ) {
        return Math.max(
            MIN_COOLDOWN_MS,
            seconds * 1000
        );
    }

    const retryDate = Date.parse(retryAfter);

    if (Number.isFinite(retryDate)) {
        return Math.max(
            MIN_COOLDOWN_MS,
            retryDate - Date.now()
        );
    }

    return MIN_COOLDOWN_MS;
}


// --------------------------------------------------
// Main backfill operation
// --------------------------------------------------

async function main() {
    const options = parseArguments(
        process.argv.slice(2)
    );

    if (!isGenreEnrichmentEnabled()) {
        throw new Error(
            "Genre enrichment is disabled. " +
            "Configure MUSICBRAINZ_USER_AGENT " +
            "in backend/.env."
        );
    }

    let lookupFailure = null;

    const results = {
        eligible: 0,
        batchSize: 0,
        attempted: 0,
        resolved: 0,
        unresolved: 0,
        deferred: 0,
        updated: 0,
        unchanged: 0,
        lastCompletedId: options.afterId,
    };


    // ----------------------------------------------
    // Create a dedicated offline enrichment service
    // ----------------------------------------------

    const service = createGenreEnrichmentService({
        intervalMs: REQUEST_INTERVAL_MS,

        timeoutMs: REQUEST_TIMEOUT_MS,

        fetchImpl: async (url, requestOptions) => {
            try {
                const response = await fetch(
                    url,
                    requestOptions
                );

                // Temporary external service failure.
                if (
                    response.status === 429 ||
                    response.status === 503
                ) {
                    const retryAfter =
                        response.headers.get(
                            "Retry-After"
                        );

                    const cooldown =
                        getCooldownMilliseconds(
                            retryAfter
                        );

                    lookupFailure = {
                        type: "temporary",
                        status: response.status,
                        retryAfter,
                        retryAt: Date.now() + cooldown,
                        message:
                            "MusicBrainz is temporarily unavailable.",
                    };

                    console.warn(
                        `[DEFERRED] MusicBrainz returned ` +
                        `HTTP ${response.status}.`
                    );

                } else if (
                    !response.ok &&
                    response.status !== 404
                ) {
                    lookupFailure = {
                        type: "http",
                        status: response.status,
                        message:
                            `Unexpected MusicBrainz HTTP ` +
                            `${response.status}.`,
                    };
                }

                // Expose the response properties expected
                // by the shared genre enrichment service.
                return {
                    ok: response.ok,
                    status: response.status,
                    headers: response.headers,
                    body: response.body,

                    json: async () => {
                        try {
                            const data =
                                await response.json();

                            if (
                                !data ||
                                typeof data !== "object" ||
                                Array.isArray(data)
                            ) {
                                throw new Error(
                                    "Invalid MusicBrainz response."
                                );
                            }

                            return data;

                        } catch (error) {
                            lookupFailure = {
                                type: "response",
                                message: error.message,
                            };

                            throw error;
                        }
                    },
                };

            } catch (error) {
                lookupFailure = {
                    type: "network",

                    message: error.message,

                    cause:
                        error.cause?.code ||
                        error.cause?.message ||
                        null,
                };

                throw error;
            }
        },
    });


    // ----------------------------------------------
    // Connect to the existing MySQL database
    // ----------------------------------------------

    const connection = await mysql.createConnection({
        host: process.env.DB_HOST,

        port: Number(
            process.env.DB_PORT || 3306
        ),

        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
    });

    try {
        console.log(
            "\nMusic Vault Genre Enrichment"
        );

        console.log(
            options.apply
                ? "Mode: APPLY CHANGES"
                : "Mode: DRY RUN"
        );

        console.log(
            `Request interval: ${REQUEST_INTERVAL_MS} ms`
        );

        console.log(
            `Request timeout: ${REQUEST_TIMEOUT_MS} ms`
        );

        console.log(
            `Batch limit: ${options.limit}`
        );

        console.log(
            `Starting after song ID: ${options.afterId}`
        );


        // ------------------------------------------
        // Retrieve songs requiring genre enrichment
        // ------------------------------------------

        const [rows] = await connection.execute(
            `SELECT
                id,
                spotify_id,
                title,
                artist_id,
                artist_name,
                album_name

             FROM songs

             WHERE id > ?

             AND spotify_id
                 REGEXP '^[A-Za-z0-9]{22}$'

             AND (
                 genres IS NULL

                 OR (
                     JSON_TYPE(genres) = 'ARRAY'

                     AND JSON_LENGTH(genres) = 0
                 )
             )

             ORDER BY id ASC`,

            [options.afterId]
        );

        results.eligible = rows.length;

        const batch = rows.slice(
            0,
            options.limit
        );

        results.batchSize = batch.length;

        console.log(
            `Eligible songs: ${results.eligible}`
        );

        console.log(
            `Songs in this batch: ${batch.length}`
        );

        if (batch.length === 0) {
            console.log(
                "\nNo eligible songs require enrichment."
            );

            return;
        }


        // ------------------------------------------
        // Process songs sequentially
        // ------------------------------------------

        for (let index = 0; index < batch.length; index++) {
            const row = batch[index];

            lookupFailure = null;

            results.attempted++;

            console.log(
                `\n[${index + 1}/${batch.length}] ` +
                `Song ID ${row.id}: ` +
                `${row.title} - ${row.artist_name}`
            );

            const track = {
                spotifyId: row.spotify_id,

                title: row.title,

                artistId: row.artist_id,

                artistName: row.artist_name,

                albumName: row.album_name,

                genres: [],
            };

            const enriched =
                await service.enrichTrack(track);


            // --------------------------------------
            // Stop on external service failure
            // --------------------------------------

            if (lookupFailure) {
                console.warn(
                    "\nBackfill paused because an " +
                    "external request failed."
                );

                console.warn(
                    lookupFailure.message
                );

                if (lookupFailure.status) {
                    console.warn(
                        `HTTP status: ${lookupFailure.status}`
                    );
                }

                if (lookupFailure.cause) {
                    console.warn(
                        `Cause: ${lookupFailure.cause}`
                    );
                }

                if (lookupFailure.retryAt) {
                    console.warn(
                        "Do not retry before: " +
                        new Date(
                            lookupFailure.retryAt
                        ).toLocaleString()
                    );
                }

                // Current song plus unattempted songs
                // in this batch are deferred.
                results.deferred =
                    batch.length - index;

                process.exitCode = 2;

                break;
            }


            // --------------------------------------
            // Inspect resolved genre metadata
            // --------------------------------------

            const genres = normalizeGenres(
                enriched?.genres
            );

            if (genres.length === 0) {
                results.unresolved++;

                results.lastCompletedId =
                    row.id;

                console.log(
                    `[UNRESOLVED] No usable genre ` +
                    `metadata was found.`
                );

                continue;
            }

            results.resolved++;

            console.log(
                `[FOUND] ${genres.join(", ")}`
            );


            // --------------------------------------
            // Preview mode
            // --------------------------------------

            if (!options.apply) {
                results.lastCompletedId =
                    row.id;

                console.log(
                    "[PREVIEW] No database update."
                );

                continue;
            }


            // --------------------------------------
            // Apply resolved genres
            // --------------------------------------

            const [result] =
                await connection.execute(
                    `UPDATE songs

                     SET genres = ?

                     WHERE id = ?

                     AND spotify_id = ?

                     AND (
                         genres IS NULL

                         OR (
                             JSON_TYPE(genres) = 'ARRAY'

                             AND JSON_LENGTH(genres) = 0
                         )
                     )`,

                    [
                        JSON.stringify(genres),
                        row.id,
                        row.spotify_id,
                    ]
                );

            if (result.affectedRows > 0) {
                results.updated++;

                console.log(
                    "[UPDATED] Genre metadata saved."
                );

            } else {
                results.unchanged++;

                console.log(
                    "[UNCHANGED] Record no longer " +
                    "requires enrichment."
                );
            }

            results.lastCompletedId =
                row.id;
        }


        // ------------------------------------------
        // Report accurate batch results
        // ------------------------------------------

        console.log(
            "\n================================"
        );

        console.log(
            "GENRE ENRICHMENT SUMMARY"
        );

        console.log(
            "================================"
        );

        console.log(
            `Eligible songs: ${results.eligible}`
        );

        console.log(
            `Songs in batch: ${results.batchSize}`
        );

        console.log(
            `Songs attempted: ${results.attempted}`
        );

        console.log(
            `Genres resolved: ${results.resolved}`
        );

        console.log(
            `Genres unresolved: ${results.unresolved}`
        );

        console.log(
            `Songs deferred: ${results.deferred}`
        );

        console.log(
            `Songs updated: ${results.updated}`
        );

        console.log(
            `Records unchanged: ${results.unchanged}`
        );

        console.log(
            `Songs outside this batch: ` +
            `${results.eligible - results.batchSize}`
        );

        console.log(
            `Last completed song ID: ` +
            `${results.lastCompletedId}`
        );

        if (!options.apply) {
            console.log(
                "\nDry run completed. " +
                "No database records were modified."
            );

        } else {
            console.log(
                "\nSuccessfully completed updates " +
                "have been preserved."
            );

            console.log(
                "Existing song IDs, populated genres, " +
                "and preferences were not replaced."
            );
        }


        // ------------------------------------------
        // Print a resumable command
        // ------------------------------------------

        if (
            results.deferred > 0 ||
            results.eligible > results.batchSize
        ) {
            const mode = options.apply
                ? "--apply"
                : "--dry-run";

            console.log(
                "\nResume processing with:"
            );

            console.log(
                `node scripts/backfill-spotify-genres.js ` +
                `${mode} ` +
                `--limit=${options.limit} ` +
                `--after-id=${results.lastCompletedId}`
            );

            if (lookupFailure?.retryAt) {
                console.log(
                    "Respect the cooldown before resuming."
                );
            }
        }

    } finally {
        await connection.end();
    }
}


main().catch(error => {
    console.error(
        "Genre backfill failed:",
        error.message
    );

    process.exitCode = 1;
});