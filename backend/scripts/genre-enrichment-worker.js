const path = require("node:path");

const DEFAULT_BATCH_SIZE = 2;
const POLL_INTERVAL_MS = 15000;

const DEFERRED_RETRY_MS = 5 * 60 * 1000;
const UNRESOLVED_RETRY_MS = 30 * 60 * 1000;

const WORKER_LOCK_NAME =
    "music_vault_genre_worker";


// --------------------------------------------------
// Utilities
// --------------------------------------------------

function sleep(milliseconds) {
    return new Promise(resolve => {
        setTimeout(resolve, milliseconds);
    });
}


function validGenres(genres) {
    return Array.isArray(genres) &&
        genres.length > 0 &&
        genres.every(genre =>
            typeof genre === "string" &&
            genre.trim().length > 0
        );
}


function toTrack(row) {
    return {
        spotifyId: row.spotify_id,
        title: row.title,
        artistId: row.artist_id,
        artistName: row.artist_name,
        albumId: row.album_id,
        albumName: row.album_name,
        durationMs: row.duration_ms,
        genres: [],
    };
}


// --------------------------------------------------
// Find and prioritize songs requiring enrichment
// --------------------------------------------------

async function getMissingGenreSongs(db) {
    const [rows] = await db.execute(
        `SELECT
            s.id,
            s.spotify_id,
            s.title,
            s.artist_id,
            s.artist_name,
            s.album_id,
            s.album_name,
            s.duration_ms,

            EXISTS (
                SELECT 1
                FROM user_song_preferences usp
                WHERE usp.song_id = s.id
            ) AS is_preferred

         FROM songs s

         WHERE s.spotify_id
             REGEXP '^[A-Za-z0-9]{22}$'

         AND (
             s.genres IS NULL

             OR (
                 JSON_TYPE(s.genres) = 'ARRAY'
                 AND JSON_LENGTH(s.genres) = 0
             )
         )

         ORDER BY
             is_preferred DESC,
             s.id DESC`
    );

    return rows;
}


// --------------------------------------------------
// Safely persist newly resolved genres
// --------------------------------------------------

async function saveGenresIfMissing(
    db,
    row,
    genres
) {
    if (!validGenres(genres)) {
        return false;
    }

    const [result] = await db.execute(
        `UPDATE songs

         SET genres = ?

         WHERE id = ?

         AND spotify_id = ?

         AND title <=> ?

         AND artist_id <=> ?

         AND artist_name <=> ?

         AND album_id <=> ?

         AND album_name <=> ?

         AND duration_ms <=> ?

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
            row.title,
            row.artist_id,
            row.artist_name,
            row.album_id,
            row.album_name,
            row.duration_ms,
        ]
    );

    return result.affectedRows === 1;
}


// --------------------------------------------------
// Process a prioritized batch
// --------------------------------------------------

async function processBatch({
    db,
    reconciler,
    retryAt = new Map(),
    batchSize = DEFAULT_BATCH_SIZE,
    now = Date.now,
    logger = console,
    shouldStop = () => false,
}) {
    const rows =
        await getMissingGenreSongs(db);

    const missingIds = new Set(
        rows.map(row => row.id)
    );

    // Remove expired retry records and records for
    // songs that no longer require enrichment.

    for (const [id, timestamp] of retryAt) {
        if (
            timestamp <= now() ||
            !missingIds.has(id)
        ) {
            retryAt.delete(id);
        }
    }

    // The SQL query places selected songs first,
    // followed by the newest catalog entries.

    const eligibleRows = rows
        .filter(row => !retryAt.has(row.id))
        .slice(0, batchSize);

    const summary = {
        missing: rows.length,

        attempted: 0,
        updated: 0,
        unresolved: 0,
        deferred: 0,
        unchanged: 0,
    };


    for (const row of eligibleRows) {
        if (shouldStop()) {
            break;
        }

        summary.attempted += 1;

        const priority =
            Number(row.is_preferred) === 1
                ? "SAVED PREFERENCE"
                : "CATALOG";

        logger.log(
            `\n[Genre Worker] Processing song ${row.id}`
        );

        logger.log(
            `[Genre Worker] Priority: ${priority}`
        );

        logger.log(
            `[Genre Worker] ${row.title} - ${row.artist_name}`
        );

        let decision;

        try {
            decision =
                await reconciler.evaluateTrack(
                    toTrack(row),

                    {
                        allowReplacement: false,
                    }
                );

        } catch (error) {
            retryAt.set(
                row.id,

                now() + DEFERRED_RETRY_MS
            );

            summary.deferred += 1;

            logger.warn(
                `[Genre Worker] Song ${row.id} deferred:`,

                error.message
            );

            continue;
        }


        // ------------------------------------------
        // No reliable genre metadata
        // ------------------------------------------

        if (!validGenres(decision?.genres)) {
            const deferred =
                decision?.action === "deferred" ||

                decision?.providers?.some(provider =>
                    provider.status === "deferred" ||

                    provider.status ===
                        "unavailable-or-no-match"
                );

            const retryDelay =
                deferred
                    ? DEFERRED_RETRY_MS
                    : UNRESOLVED_RETRY_MS;

            retryAt.set(
                row.id,

                now() + retryDelay
            );

            if (deferred) {
                summary.deferred += 1;

            } else {
                summary.unresolved += 1;
            }

            logger.log(
                `[Genre Worker] Song ${row.id}: ` +

                (
                    deferred
                        ? "Deferred"
                        : "No reliable genres found"
                )
            );

            logger.log(
                "[Genre Worker] Next eligible retry:",

                new Date(
                    now() + retryDelay
                ).toLocaleString()
            );

            continue;
        }


        // ------------------------------------------
        // Successful genre enrichment
        // ------------------------------------------

        const updated =
            await saveGenresIfMissing(
                db,
                row,
                decision.genres
            );

        if (updated) {
            retryAt.delete(row.id);

            summary.updated += 1;

            logger.log(
                `[Genre Worker] Updated song ${row.id}:`,

                decision.genres.join(", ")
            );

        } else {
            // Another process may have modified
            // or populated the song already.

            retryAt.set(
                row.id,

                now() + DEFERRED_RETRY_MS
            );

            summary.unchanged += 1;

            logger.log(
                `[Genre Worker] Song ${row.id} ` +
                "changed elsewhere; update skipped."
            );
        }
    }

    return summary;
}


// --------------------------------------------------
// Worker runtime
// --------------------------------------------------

async function main() {
    require("dotenv").config({
        path: path.resolve(__dirname, "../.env"),
        quiet: true,
    });

    const {
        createConfiguredGenreReconciliationService,
        isReconciliationEnabled,
    } = require(
        "../src/services/genreReconciliationService"
    );

    if (!isReconciliationEnabled()) {
        throw new Error(
            "GENRE_RECONCILIATION_ENABLED " +
            "must be true in the worker process."
        );
    }

    const args = process.argv.slice(2);

    if (args.some(arg => arg !== "--once")) {
        throw new Error(
            "Usage: node scripts/genre-enrichment-worker.js [--once]"
        );
    }

    const runOnce =
        args.includes("--once");

    const pool = require("../config/db");

    let connection;
    let lockAcquired = false;
    let stopping = false;

    const retryAt = new Map();


    const requestStop = () => {
        if (!stopping) {
            console.log(
                "\n[Genre Worker] Shutdown requested."
            );
        }

        stopping = true;
    };


    process.on("SIGINT", requestStop);
    process.on("SIGTERM", requestStop);


    try {
        connection =
            await pool.getConnection();


        // Prevent duplicate worker instances.

        const [lockRows] =
            await connection.execute(
                "SELECT GET_LOCK(?, 0) AS acquired",

                [WORKER_LOCK_NAME]
            );

        lockAcquired =
            Number(lockRows[0].acquired) === 1;

        if (!lockAcquired) {
            throw new Error(
                "Another genre worker is already running."
            );
        }


        // Preserve external provider rate limits.

        const reconciler =
            createConfiguredGenreReconciliationService({
                timeoutMs: 15000,

                musicBrainzIntervalMs: 3000,

                wikidataIntervalMs: 3000,

                itunesIntervalMs: 4000,
            });


        console.log(
            "\n=================================="
        );

        console.log(
            "Music Vault Background Genre Worker"
        );

        console.log(
            "=================================="
        );

        console.log(
            "Mode:",

            runOnce
                ? "Single batch"
                : "Continuous"
        );

        console.log(
            "Batch size:",
            DEFAULT_BATCH_SIZE
        );

        console.log(
            "Polling interval:",
            POLL_INTERVAL_MS,
            "ms"
        );

        console.log(
            "Priority 1: Saved preferences"
        );

        console.log(
            "Priority 2: Newest catalog songs"
        );

        console.log(
            "Song selection is independent of this worker."
        );


        do {
            const summary =
                await processBatch({
                    db: connection,

                    reconciler,

                    retryAt,

                    shouldStop: () => stopping,
                });


            if (
                summary.attempted > 0 ||
                runOnce
            ) {
                console.log(
                    "\n[Genre Worker] Batch results:"
                );

                console.table(summary);
            }


            if (runOnce || stopping) {
                break;
            }

            // Recheck the database after every small
            // batch to discover recently selected songs.

            await sleep(POLL_INTERVAL_MS);

        } while (!stopping);


    } finally {
        try {
            if (connection) {
                try {
                    if (lockAcquired) {
                        await connection.execute(
                            "SELECT RELEASE_LOCK(?)",

                            [WORKER_LOCK_NAME]
                        );
                    }

                } finally {
                    connection.release();
                }
            }

        } finally {
            await pool.end();

            process.removeListener(
                "SIGINT",
                requestStop
            );

            process.removeListener(
                "SIGTERM",
                requestStop
            );
        }
    }


    console.log(
        "[Genre Worker] Stopped."
    );
}


// --------------------------------------------------
// Exports for automated testing
// --------------------------------------------------

module.exports = {
    validGenres,
    toTrack,
    getMissingGenreSongs,
    saveGenresIfMissing,
    processBatch,
};


if (require.main === module) {
    main().catch(error => {
        console.error(
            "[Genre Worker] Fatal error:",

            error.message
        );

        process.exitCode = 1;
    });
}