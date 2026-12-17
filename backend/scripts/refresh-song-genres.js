const path = require("node:path");

const readline =
    require("node:readline/promises");

require("dotenv").config({
    path: path.resolve(
        __dirname,
        "../.env"
    ),
});

const db = require("../config/db");

const {
    createWikidataGenreService,
} = require(
    "../src/services/wikidataGenreService"
);

const {
    readStoredGenres,
} = require(
    "../src/services/genreEnrichmentService"
);


// --------------------------------------------------
// Argument handling
// --------------------------------------------------

function parseArguments(args) {
    const options = {
        id: null,
        apply: false,
    };

    for (const arg of args) {
        if (arg.startsWith("--id=")) {
            options.id =
                Number(arg.slice(5));

        } else if (arg === "--apply") {
            options.apply = true;

        } else if (arg === "--dry-run") {
            // Preview is the default mode.

        } else {
            throw new Error(
                `Unknown argument: ${arg}`
            );
        }
    }

    if (
        !Number.isSafeInteger(options.id) ||
        options.id <= 0
    ) {
        throw new Error(
            "Provide a valid numeric song ID " +
            "using --id=<number>."
        );
    }

    if (
        options.apply &&
        args.includes("--dry-run")
    ) {
        throw new Error(
            "Choose either --apply or --dry-run."
        );
    }

    return options;
}


// --------------------------------------------------
// Comparison
// --------------------------------------------------

function sameGenres(first, second) {
    return (
        JSON.stringify(first) ===
        JSON.stringify(second)
    );
}


// --------------------------------------------------
// Main operation
// --------------------------------------------------

async function main() {
    const options =
        parseArguments(
            process.argv.slice(2)
        );

    const userAgent = (
        process.env.WIKIDATA_USER_AGENT ||
        process.env.MUSICBRAINZ_USER_AGENT ||
        ""
    ).trim();

    if (!userAgent) {
        throw new Error(
            "WIKIDATA_USER_AGENT is missing."
        );
    }

    if (
        process.env.WIKIDATA_GENRE_FALLBACK !==
        "true"
    ) {
        throw new Error(
            "Wikidata is not enabled."
        );
    }

    const [rows] = await db.execute(
        `SELECT
            id,
            spotify_id,
            title,
            artist_id,
            artist_name,
            album_id,
            album_name,
            genres,
            CAST(genres AS CHAR) AS original_genres

         FROM songs

         WHERE id = ?`,

        [options.id]
    );

    if (rows.length !== 1) {
        throw new Error(
            "Song not found."
        );
    }

    const row = rows[0];

    if (
        !/^[A-Za-z0-9]{22}$/.test(
            row.spotify_id
        )
    ) {
        throw new Error(
            "This is not a supported Spotify track."
        );
    }

    const previousGenres =
        readStoredGenres(row.genres);

    const track = {
        spotifyId: row.spotify_id,

        title: row.title,

        artistId: row.artist_id,

        artistName: row.artist_name,

        albumId: row.album_id,

        albumName: row.album_name,

        genres: [],
    };

    const service =
        createWikidataGenreService({
            trackFirst: true,

            intervalMs: 3000,

            timeoutMs: 15000,
        });

    console.log(
        "\nMusic Vault Genre Review"
    );

    console.log(
        "Mode:",
        options.apply
            ? "REVIEW AND APPLY"
            : "DRY RUN"
    );

    console.log(
        "Song ID:",
        row.id
    );

    console.log(
        "Song:",
        row.title
    );

    console.log(
        "Artist:",
        row.artist_name
    );

    console.log(
        "Existing genres:",
        previousGenres
    );

    const result =
        await service.getGenreEvidence(track);

    console.log(
        "\nMetadata source:",
        result.source
    );

    console.log(
        "Classification scope:",
        result.scope || "Unavailable"
    );

    console.log(
        "Lookup status:",
        result.status
    );

    console.log(
        "Proposed genres:",
        result.genres
    );

    if (result.evidence.length > 0) {
        console.table(
            result.evidence
        );
    }

    if (result.status === "deferred") {
        console.warn(
            "\nExternal service unavailable."
        );

        console.warn(result.error);

        console.log(
            "Existing genres preserved."
        );

        process.exitCode = 2;

        return;
    }

    if (result.genres.length === 0) {
        console.log(
            "\nNo usable replacement genres."
        );

        console.log(
            "Existing genres preserved."
        );

        return;
    }

    if (
        sameGenres(
            previousGenres,
            result.genres
        )
    ) {
        console.log(
            "\nNo genre changes are necessary."
        );

        return;
    }

    if (!options.apply) {
        console.log(
            "\nDry run completed."
        );

        console.log(
            "No database records were modified."
        );

        return;
    }


    // ----------------------------------------------
    // Require explicit approval
    // ----------------------------------------------

    if (result.scope === "artist") {
        console.warn(
            "\nWARNING: The proposed genres " +
            "describe the artist, not necessarily " +
            "this specific recording."
        );
    }

    if (result.scope === "album") {
        console.warn(
            "\nWARNING: Album genres may not " +
            "describe every recording on the album."
        );
    }

    const terminal =
        readline.createInterface({
            input: process.stdin,

            output: process.stdout,
        });

    let confirmation;

    try {
        confirmation =
            await terminal.question(
                "\nType APPLY to approve the " +
                "displayed genre replacement: "
            );

    } finally {
        terminal.close();
    }

    if (confirmation.trim() !== "APPLY") {
        console.log(
            "Update cancelled."
        );

        return;
    }


    // ----------------------------------------------
    // Update only the reviewed genre field
    // ----------------------------------------------

    const [update] = await db.execute(
        `UPDATE songs

         SET genres = ?

         WHERE id = ?

         AND spotify_id = ?

         AND (
             CAST(genres AS CHAR) <=> ?
         )`,

        [
            JSON.stringify(result.genres),

            row.id,

            row.spotify_id,

            row.original_genres,
        ]
    );

    if (update.affectedRows !== 1) {
        throw new Error(
            "Song changed after the review. " +
            "Run the preview again."
        );
    }

    console.log(
        "\n[PASS] Genre metadata updated."
    );

    console.log(
        "Song ID preserved:",
        row.id
    );

    console.log(
        "New genres:",
        result.genres
    );

    console.log(
        "User preference relationships " +
        "were not modified."
    );
}


main()
    .catch(error => {
        console.error(
            "Genre refresh failed:",
            error.message
        );

        process.exitCode = 1;
    })
    .finally(async () => {
        await db.end();
    });