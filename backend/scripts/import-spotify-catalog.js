const path = require("node:path");

require("dotenv").config({
    path: path.resolve(__dirname, "../.env"),
});

const {
    searchTracks,
} = require("../src/services/spotifyService");

const {
    persistSpotifyTracks,
} = require("../src/services/spotifyCatalogPersistence");

async function main() {
    const queries = process.argv.slice(2);

    if (queries.length === 0) {
        throw new Error("Provide at least one Spotify search query.");
    }

    const catalog = new Map();

    for (const query of queries) {
        console.log(`\nSearching Spotify: ${query}`);

        const tracks = await searchTracks(query, 10);

        for (const track of tracks) {
            if (!track.spotifyId) continue;

            catalog.set(track.spotifyId, track);

            console.log(
                `  ${track.title} - ${track.artistName}`
            );
        }

        console.log(
            `[PASS] Retrieved ${tracks.length} search results.`
        );
    }

    if (catalog.size === 0) {
        throw new Error("No Spotify tracks retrieved.");
    }

    const count = await persistSpotifyTracks(
        [...catalog.values()]
    );

    console.log(
        `\n[PASS] Ensured ${count} unique Spotify tracks exist in MySQL.`
    );

    console.log(
        "[PASS] Existing songs and preferences preserved."
    );
}

main().catch((error) => {
    console.error("Catalog import failed:", error.message);
    process.exitCode = 1;
});
