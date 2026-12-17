const {
    getMissingGenreSongs,
    processBatch,
} = require(
    "../scripts/genre-enrichment-worker"
);


describe("Genre worker processing priority", () => {

    test(
        "orders saved preferences before newer catalog songs",

        async () => {
            const db = {
                execute: jest.fn()
                    .mockResolvedValue([[]]),
            };

            await getMissingGenreSongs(db);

            const sql =
                db.execute.mock.calls[0][0];

            expect(sql)
                .toContain(
                    "user_song_preferences"
                );

            expect(sql)
                .toContain(
                    "usp.song_id = s.id"
                );

            expect(sql)
                .toMatch(
                    /ORDER BY\s+is_preferred DESC,\s+s\.id DESC/
                );
        }
    );


    test(
        "processes prioritized songs before ordinary catalog entries",

        async () => {
            const preferredSong = {
                id: 100,

                spotify_id: "A".repeat(22),

                title: "Preferred Fixture Song",

                artist_name: "Fixture Artist",

                is_preferred: 1,
            };

            const catalogSong = {
                id: 200,

                spotify_id: "B".repeat(22),

                title: "Catalog Fixture Song",

                artist_name: "Fixture Artist",

                is_preferred: 0,
            };

            const db = {
                execute: jest.fn()
                    .mockResolvedValue([
                        [
                            preferredSong,
                            catalogSong,
                        ],
                    ]),
            };

            const reconciler = {
                evaluateTrack: jest.fn()
                    .mockResolvedValue({
                        genres: [],
                    }),
            };

            const logger = {
                log: jest.fn(),
                warn: jest.fn(),
            };

            const summary =
                await processBatch({
                    db,
                    reconciler,
                    logger,

                    batchSize: 1,
                });

            expect(summary.attempted)
                .toBe(1);

            expect(
                reconciler.evaluateTrack
                    .mock.calls[0][0].spotifyId
            ).toBe(
                preferredSong.spotify_id
            );
        }
    );
});