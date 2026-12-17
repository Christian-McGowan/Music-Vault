const crypto = require("node:crypto");

const db = require("../config/db");

jest.mock(
    "../src/services/genreEnrichmentService",
    () => {
        const actual = jest.requireActual(
            "../src/services/genreEnrichmentService"
        );

        return {
            ...actual,

            isGenreEnrichmentEnabled: jest.fn(),

            enrichTrack: jest.fn(),
        };
    }
);


const {
    isGenreEnrichmentEnabled,
    enrichTrack,
    readStoredGenres,
} = require(
    "../src/services/genreEnrichmentService"
);

const {
    persistSpotifyTracks,
} = require(
    "../src/services/spotifyCatalogPersistence"
);

const {
    getSongBySpotifyId,
    upsertSong,
} = require(
    "../src/models/songModel"
);


describe("Spotify Catalog Genre Persistence", () => {
    const createdSongIds = new Set();


    function createFixtureTrack(genres = []) {
        // 11 random bytes produce 22 hexadecimal
        // characters, matching the Spotify ID format.
        const spotifyId = crypto
            .randomBytes(11)
            .toString("hex");

        createdSongIds.add(spotifyId);

        return {
            spotifyId,

            title: "Fixture Track",

            artistId: "A".repeat(22),

            artistName: "Fixture Artist",

            albumId: null,
            albumName: null,
            albumImageUrl: null,

            genres,

            durationMs: 200000,

            explicit: false,

            spotifyUrl: null,
        };
    }


    beforeEach(() => {
        isGenreEnrichmentEnabled
            .mockReset()
            .mockReturnValue(true);

        enrichTrack
            .mockReset()
            .mockImplementation(
                async track => ({
                    ...track,

                    genres: ["electronic"],
                })
            );
    });


    afterEach(async () => {
        for (const spotifyId of createdSongIds) {
            await db.execute(
                `DELETE FROM songs

                 WHERE spotify_id = ?`,

                [spotifyId]
            );
        }

        createdSongIds.clear();
    });


    afterAll(async () => {
        await db.end();
    });


    test("automatically enriches a newly persisted Spotify song", async () => {
        const track = createFixtureTrack();

        const count =
            await persistSpotifyTracks([track]);

        expect(count).toBe(1);

        const savedSong =
            await getSongBySpotifyId(
                track.spotifyId
            );

        expect(savedSong).not.toBeNull();

        expect(
            readStoredGenres(savedSong.genres)
        ).toEqual([
            "electronic",
        ]);

        expect(enrichTrack)
            .toHaveBeenCalledTimes(1);
    });


    test("fills missing genres when an existing song is reimported", async () => {
        const track = createFixtureTrack();

        // Simulate a song imported before genre
        // enrichment was enabled.
        isGenreEnrichmentEnabled
            .mockReturnValue(false);

        await persistSpotifyTracks([track]);

        const originalSong =
            await getSongBySpotifyId(
                track.spotifyId
            );

        expect(
            readStoredGenres(originalSong.genres)
        ).toEqual([]);

        // Enable enrichment and import again.
        isGenreEnrichmentEnabled
            .mockReturnValue(true);

        await persistSpotifyTracks([track]);

        const enrichedSong =
            await getSongBySpotifyId(
                track.spotifyId
            );

        expect(enrichedSong.id)
            .toBe(originalSong.id);

        expect(
            readStoredGenres(enrichedSong.genres)
        ).toEqual([
            "electronic",
        ]);
    });


    test("preserves existing genres during reimports", async () => {
        const track =
            createFixtureTrack(["rock"]);

        await persistSpotifyTracks([track]);

        // Reimport without genre metadata.
        await persistSpotifyTracks([
            {
                ...track,
                genres: [],
            },
        ]);

        // Reimport with a different classification.
        await persistSpotifyTracks([
            {
                ...track,
                genres: ["electronic"],
            },
        ]);

        const savedSong =
            await getSongBySpotifyId(
                track.spotifyId
            );

        expect(
            readStoredGenres(savedSong.genres)
        ).toEqual([
            "rock",
        ]);

        expect(enrichTrack)
            .not
            .toHaveBeenCalled();
    });


    test("still persists songs when genre metadata cannot be resolved", async () => {
        const track = createFixtureTrack();

        enrichTrack.mockImplementation(
            async input => ({
                ...input,

                genres: [],
            })
        );

        const count =
            await persistSpotifyTracks([track]);

        expect(count).toBe(1);

        const savedSong =
            await getSongBySpotifyId(
                track.spotifyId
            );

        expect(savedSong).not.toBeNull();

        expect(
            readStoredGenres(savedSong.genres)
        ).toEqual([]);
    });


    test("general song upserts do not overwrite genres with an empty array", async () => {
        const track =
            createFixtureTrack(["metal"]);

        await persistSpotifyTracks([track]);

        await upsertSong({
            ...track,

            genres: [],
        });

        const savedSong =
            await getSongBySpotifyId(
                track.spotifyId
            );

        expect(
            readStoredGenres(savedSong.genres)
        ).toEqual([
            "metal",
        ]);
    });
});