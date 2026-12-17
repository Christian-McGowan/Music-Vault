const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs/promises");

const mysql = require("mysql2/promise");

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


const DEFAULT_BATCH_SIZE = 10;
const MAX_BATCH_SIZE = 100;

const PLAN_VERSION = 1;


// --------------------------------------------------
// Command-line arguments
// --------------------------------------------------

function parseArguments(args) {
    const options = {
        apply: false,
        dryRun: false,
        replace: false,

        limit: DEFAULT_BATCH_SIZE,
        afterId: 0,

        plan: null,
    };

    for (const arg of args) {
        if (arg === "--apply") {
            options.apply = true;

        } else if (arg === "--dry-run") {
            options.dryRun = true;

        } else if (arg === "--replace") {
            options.replace = true;

        } else if (arg.startsWith("--limit=")) {
            options.limit = Number(arg.slice(8));

        } else if (arg.startsWith("--after-id=")) {
            options.afterId = Number(arg.slice(11));

        } else if (arg.startsWith("--plan=")) {
            const filename = arg.slice(7);

            if (!filename.trim()) {
                throw new Error(
                    "Plan filename cannot be empty."
                );
            }

            options.plan = path.resolve(filename);

        } else {
            throw new Error(
                `Unknown argument: ${arg}`
            );
        }
    }

    if (options.apply && options.dryRun) {
        throw new Error(
            "Choose --dry-run or --apply, not both."
        );
    }

    if (
        !Number.isSafeInteger(options.limit) ||
        options.limit < 1 ||
        options.limit > MAX_BATCH_SIZE
    ) {
        throw new Error(
            "Batch size must be between 1 and 100."
        );
    }

    if (
        !Number.isSafeInteger(options.afterId) ||
        options.afterId < 0
    ) {
        throw new Error(
            "Invalid --after-id value."
        );
    }

    if (options.apply && !options.plan) {
        throw new Error(
            "--apply requires a saved --plan file."
        );
    }

    if (
        options.apply &&
        (
            options.replace ||
            args.some(arg =>
                arg.startsWith("--limit=") ||
                arg.startsWith("--after-id=")
            )
        )
    ) {
        throw new Error(
            "Choose replacement and batch options " +
            "during the dry run, not during apply."
        );
    }

    if (!options.plan) {
        options.plan = path.join(
            os.tmpdir(),

            `musicvault-genre-plan-${Date.now()}.json`
        );
    }

    return options;
}


// --------------------------------------------------
// Database helpers
// --------------------------------------------------

async function connectDatabase() {
    return mysql.createConnection({
        host: process.env.DB_HOST,

        port: Number(
            process.env.DB_PORT || 3306
        ),

        user: process.env.DB_USER,

        password: process.env.DB_PASSWORD,

        database: process.env.DB_NAME,
    });
}


async function getDatabaseIdentity(connection) {
    const [rows] = await connection.execute(
        `SELECT
            DATABASE() AS databaseName,
            @@server_uuid AS serverId`
    );

    return rows[0];
}


function parseStoredGenres(value) {
    if (value === null) {
        return [];
    }

    const parsed = JSON.parse(value);

    if (
        !Array.isArray(parsed) ||
        parsed.some(genre =>
            typeof genre !== "string"
        )
    ) {
        throw new Error(
            "Stored genres are not a valid string array."
        );
    }

    return parsed;
}


function validGenreArray(value) {
    return Array.isArray(value) &&
        value.every(genre =>
            typeof genre === "string" &&
            genre.trim().length > 0
        );
}


async function getSongs(connection, options) {
    const [rows] = await connection.execute(
        `SELECT
            id,
            spotify_id,
            title,
            artist_id,
            artist_name,
            album_id,
            album_name,
            duration_ms,

            CAST(genres AS CHAR)
                AS originalGenres,

            CAST(updated_at AS CHAR)
                AS originalUpdatedAt

         FROM songs

         WHERE id > ?

         AND spotify_id
             REGEXP '^[A-Za-z0-9]{22}$'

         ORDER BY id ASC

         LIMIT ?`,

        [
            options.afterId,
            options.limit,
        ]
    );

    return rows;
}


// --------------------------------------------------
// Dry-run workflow
// --------------------------------------------------

async function createPlan(
    connection,
    options,
    identity
) {
    const service =
        createConfiguredGenreReconciliationService();

    const rows =
        await getSongs(connection, options);

    const entries = [];

    const summary = {
        examined: 0,
        filled: 0,
        "reordered-or-extended": 0,
        replaced: 0,
        preserved: 0,
        conflict: 0,
        deferred: 0,
        invalid: 0,
        proposedUpdates: 0,
    };

    console.log(
        "\nMusic Vault Genre Reconciliation"
    );

    console.log("Mode: DRY RUN");

    console.log(
        "Database:",
        identity.databaseName
    );

    console.log(
        "Replacement allowed:",
        options.replace
    );

    console.log(
        "Songs in batch:",
        rows.length
    );


    for (const row of rows) {
        summary.examined += 1;

        console.log(
            `\n[${summary.examined}/${rows.length}] ` +
            `Song ID ${row.id}: ` +
            `${row.title} - ${row.artist_name}`
        );

        let previousGenres;

        try {
            previousGenres = parseStoredGenres(
                row.originalGenres
            );

        } catch (error) {
            summary.invalid += 1;

            console.warn(
                "[SKIPPED]",
                error.message
            );

            continue;
        }

        const track = {
            spotifyId: row.spotify_id,

            title: row.title,

            artistId: row.artist_id,

            artistName: row.artist_name,

            albumId: row.album_id,

            albumName: row.album_name,

            durationMs: row.duration_ms,

            genres: previousGenres,
        };

        const decision =
            await service.evaluateTrack(
                track,

                {
                    allowReplacement:
                        options.replace,
                }
            );

        summary[decision.action] =
            (summary[decision.action] || 0) + 1;

        if (decision.changed) {
            summary.proposedUpdates += 1;
        }

        console.log(
            "Existing:",
            previousGenres
        );

        console.log(
            "Proposed:",
            decision.genres
        );

        console.log(
            "Decision:",
            decision.action
        );

        console.log(
            "Reason:",
            decision.reason
        );

        console.table(
            decision.providers.map(provider => ({
                provider: provider.source,
                scope: provider.scope,
                status: provider.status,
                genres: provider.genres.join(", "),
            }))
        );

        entries.push({
            id: row.id,

            spotifyId: row.spotify_id,

            originalGenres:
                row.originalGenres,

            originalUpdatedAt:
                row.originalUpdatedAt,

            previousGenres,

            proposedGenres:
                decision.genres,

            action:
                decision.action,

            changed:
                decision.changed,

            reason:
                decision.reason,

            providers:
                decision.providers,
        });
    }


    const plan = {
        version: PLAN_VERSION,

        createdAt:
            new Date().toISOString(),

        database: identity,

        allowReplacement:
            options.replace,

        afterId:
            options.afterId,

        lastExaminedId:
            rows.length > 0
                ? rows[rows.length - 1].id
                : options.afterId,

        summary,

        entries,
    };


    // Use exclusive creation to avoid accidentally
    // overwriting an earlier audit plan.
    await fs.writeFile(
        options.plan,

        JSON.stringify(plan, null, 2),

        {
            encoding: "utf8",
            flag: "wx",
            mode: 0o600,
        }
    );

    console.log(
        "\n=================================="
    );

    console.log(
        "GENRE RECONCILIATION SUMMARY"
    );

    console.log(
        "=================================="
    );

    console.table(summary);

    console.log(
        "Database records updated: 0"
    );

    console.log(
        "Preference records updated: 0"
    );

    console.log(
        "\nPlan saved to:",
        options.plan
    );

    console.log(
        "\nApply the saved plan with:"
    );

    console.log(
        `node scripts/reconcile-song-genres.js ` +
        `--apply "--plan=${options.plan}"`
    );

    console.log(
        "\nLast examined song ID:",
        plan.lastExaminedId
    );

    console.log(
        "Dry run completed. " +
        "No database records were modified."
    );
}


// --------------------------------------------------
// Saved-plan validation
// --------------------------------------------------

function validatePlan(plan, identity) {
    if (
        !plan ||
        plan.version !== PLAN_VERSION ||
        !Array.isArray(plan.entries) ||
        plan.entries.length > MAX_BATCH_SIZE
    ) {
        throw new Error(
            "Invalid reconciliation plan."
        );
    }

    if (
        plan.database?.databaseName !==
            identity.databaseName ||

        plan.database?.serverId !==
            identity.serverId
    ) {
        throw new Error(
            "The plan belongs to a different database."
        );
    }

    const seenIds = new Set();

    for (const entry of plan.entries) {
        if (
            !Number.isSafeInteger(entry.id) ||
            entry.id < 1 ||

            !/^[A-Za-z0-9]{22}$/.test(
                entry.spotifyId
            ) ||

            seenIds.has(entry.id) ||

            typeof entry.changed !== "boolean"
        ) {
            throw new Error(
                "Invalid song identity in the plan."
            );
        }

        seenIds.add(entry.id);

        if (!entry.changed) {
            continue;
        }

        if (
            !validGenreArray(entry.proposedGenres) ||
            entry.proposedGenres.length === 0 ||

            ![
                "filled",
                "reordered-or-extended",
                "replaced",
            ].includes(entry.action) ||

            (
                entry.action === "replaced" &&
                plan.allowReplacement !== true
            ) ||

            (
                entry.originalGenres !== null &&
                typeof entry.originalGenres !== "string"
            ) ||

            (
                entry.originalUpdatedAt !== null &&
                typeof entry.originalUpdatedAt !== "string"
            )
        ) {
            throw new Error(
                `Invalid proposed update for song ${entry.id}.`
            );
        }

        const stored = parseStoredGenres(
            entry.originalGenres
        );

        if (
            JSON.stringify(stored) !==
            JSON.stringify(entry.previousGenres)
        ) {
            throw new Error(
                `Invalid original value for song ${entry.id}.`
            );
        }
    }
}


// --------------------------------------------------
// Apply workflow
// --------------------------------------------------

async function applyPlan(
    connection,
    options,
    identity
) {
    const contents = await fs.readFile(
        options.plan,
        "utf8"
    );

    const plan = JSON.parse(contents);

    validatePlan(plan, identity);

    const updates = plan.entries.filter(
        entry => entry.changed
    );

    console.log(
        "\nMusic Vault Genre Reconciliation"
    );

    console.log("Mode: APPLY SAVED PLAN");

    console.log(
        "Database:",
        identity.databaseName
    );

    console.log(
        "Proposed updates:",
        updates.length
    );

    if (updates.length === 0) {
        console.log(
            "No eligible changes to apply."
        );

        return;
    }

    let updated = 0;

    await connection.beginTransaction();

    try {
        for (const entry of updates) {
            const [result] = await connection.execute(
                `UPDATE songs

                 SET genres = ?

                 WHERE id = ?

                 AND spotify_id = ?

                 AND (
                     CAST(
                         CAST(genres AS CHAR)
                         AS BINARY
                     )
                     <=>
                     CAST(? AS BINARY)
                 )

                 AND (
                     CAST(updated_at AS CHAR)
                     <=> ?
                 )`,

                [
                    JSON.stringify(
                        entry.proposedGenres
                    ),

                    entry.id,

                    entry.spotifyId,

                    entry.originalGenres,

                    entry.originalUpdatedAt,
                ]
            );

            if (result.affectedRows !== 1) {
                throw new Error(
                    `Song ${entry.id} changed after ` +
                    "the dry run. Generate a new plan."
                );
            }

            updated += 1;

            console.log(
                `[STAGED] Song ${entry.id}:`,

                entry.proposedGenres
            );
        }

        await connection.commit();

    } catch (error) {
        await connection.rollback();

        throw new Error(
            "Entire reconciliation batch rolled back: " +
            error.message
        );
    }

    console.log(
        "\n=================================="
    );

    console.log(
        "RECONCILIATION APPLY RESULTS"
    );

    console.log(
        "=================================="
    );

    console.log(
        "Songs updated:",
        updated
    );

    console.log(
        "Preference records updated: 0"
    );

    console.log(
        "External API requests during apply: 0"
    );

    console.log(
        "Existing song IDs were preserved."
    );
}


// --------------------------------------------------
// Main
// --------------------------------------------------

async function main() {
    const options = parseArguments(
        process.argv.slice(2)
    );

    if (!isReconciliationEnabled()) {
        throw new Error(
            "GENRE_RECONCILIATION_ENABLED is not true."
        );
    }

    const connection =
        await connectDatabase();

    try {
        const identity =
            await getDatabaseIdentity(
                connection
            );

        if (options.apply) {
            await applyPlan(
                connection,
                options,
                identity
            );

        } else {
            await createPlan(
                connection,
                options,
                identity
            );
        }

    } finally {
        await connection.end();
    }
}


main().catch(error => {
    console.error(
        "\nReconciliation failed:",
        error.message
    );

    process.exitCode = 1;
});