const {
    validGenres,
    saveGenresIfMissing,
    processBatch,
} = require(
    "../scripts/genre-enrichment-worker"
);


const fixtureSong = {
    id: 100,

    spotify_id: "A".repeat(22),

    title: "Fixture Song",

    artist_id: "B".repeat(22),

    artist_name: "Fixture Artist",

    album_id: "C".repeat(22),

    album_name: "Fixture Album",

    duration_ms: 200000,
};


function createLogger() {
    return {
        log: jest.fn(),
        warn: jest.fn(),
    };
}


describe("Background genre enrichment worker", () => {

    test(
        "rejects empty and invalid genre values",

        () => {
            expect(validGenres([]))
                .toBe(false);

            expect(validGenres(null))
                .toBe(false);

            expect(validGenres([""]))
                .toBe(false);

            expect(validGenres([123]))
                .toBe(false);

            expect(validGenres(["electronic"]))
                .toBe(true);
        }
    );


    test(
        "automatically populates missing genres",

        async () => {
            const db = {
                execute: jest.fn()
                    .mockResolvedValueOnce([
                        [fixtureSong],
                    ])
                    .mockResolvedValueOnce([
                        { affectedRows: 1 },
                    ]),
            };

            const reconciler = {
                evaluateTrack: jest.fn()
                    .mockResolvedValue({
                        action: "filled",

                        genres: ["techno"],
                    }),
            };

            const summary =
                await processBatch({
                    db,
                    reconciler,
                    logger: createLogger(),
                });

            expect(summary.attempted)
                .toBe(1);

            expect(summary.updated)
                .toBe(1);

            expect(db.execute)
                .toHaveBeenCalledTimes(2);

            expect(
                db.execute.mock.calls[1][1][0]
            ).toBe(
                JSON.stringify(["techno"])
            );
        }
    );


    test(
        "does not update the database when no genres are resolved",

        async () => {
            const db = {
                execute: jest.fn()
                    .mockResolvedValue([
                        [fixtureSong],
                    ]),
            };

            const reconciler = {
                evaluateTrack: jest.fn()
                    .mockResolvedValue({
                        action: "preserved",

                        genres: [],
                    }),
            };

            const summary =
                await processBatch({
                    db,
                    reconciler,
                    logger: createLogger(),
                });

            expect(summary.updated)
                .toBe(0);

            expect(summary.unresolved)
                .toBe(1);

            expect(db.execute)
                .toHaveBeenCalledTimes(1);
        }
    );


    test(
        "defers temporarily unavailable provider results",

        async () => {
            const db = {
                execute: jest.fn()
                    .mockResolvedValue([
                        [fixtureSong],
                    ]),
            };

            const reconciler = {
                evaluateTrack: jest.fn()
                    .mockResolvedValue({
                        action: "deferred",

                        genres: [],
                    }),
            };

            const retryAt = new Map();

            const summary =
                await processBatch({
                    db,
                    reconciler,
                    retryAt,
                    now: () => 1000,
                    logger: createLogger(),
                });

            expect(summary.deferred)
                .toBe(1);

            expect(
                retryAt.get(fixtureSong.id)
            ).toBe(
                1000 + 5 * 60 * 1000
            );

            expect(db.execute)
                .toHaveBeenCalledTimes(1);
        }
    );


    test(
        "skips songs that are waiting for a retry",

        async () => {
            const db = {
                execute: jest.fn()
                    .mockResolvedValue([
                        [fixtureSong],
                    ]),
            };

            const reconciler = {
                evaluateTrack: jest.fn(),
            };

            const retryAt = new Map([
                [fixtureSong.id, 100000],
            ]);

            const summary =
                await processBatch({
                    db,
                    reconciler,
                    retryAt,
                    now: () => 1000,
                    logger: createLogger(),
                });

            expect(summary.attempted)
                .toBe(0);

            expect(reconciler.evaluateTrack)
                .not.toHaveBeenCalled();
        }
    );


    test(
        "protects genres populated by another process",

        async () => {
            const db = {
                execute: jest.fn()
                    .mockResolvedValue([
                        { affectedRows: 0 },
                    ]),
            };

            const updated =
                await saveGenresIfMissing(
                    db,

                    fixtureSong,

                    ["metal"]
                );

            expect(updated)
                .toBe(false);

            const sql =
                db.execute.mock.calls[0][0];

            expect(sql)
                .toContain("UPDATE songs");

            expect(sql)
                .toContain("genres IS NULL");

            expect(sql)
                .toContain(
                    "JSON_LENGTH(genres) = 0"
                );

            expect(sql)
                .not.toContain(
                    "user_song_preferences"
                );
        }
    );


    test(
        "continues processing when one lookup fails",

        async () => {
            const secondSong = {
                ...fixtureSong,

                id: 101,

                spotify_id: "D".repeat(22),

                title: "Second Fixture Song",
            };

            const db = {
                execute: jest.fn()
                    .mockResolvedValueOnce([
                        [fixtureSong, secondSong],
                    ])
                    .mockResolvedValueOnce([
                        { affectedRows: 1 },
                    ]),
            };

            const reconciler = {
                evaluateTrack: jest.fn()
                    .mockRejectedValueOnce(
                        new Error(
                            "Service unavailable"
                        )
                    )
                    .mockResolvedValueOnce({
                        genres: ["rock"],
                    }),
            };

            const summary =
                await processBatch({
                    db,
                    reconciler,
                    logger: createLogger(),
                });

            expect(summary.attempted)
                .toBe(2);

            expect(summary.deferred)
                .toBe(1);

            expect(summary.updated)
                .toBe(1);
        }
    );


    test(
        "limits processing to the configured batch size",

        async () => {
            const songs = [
                fixtureSong,

                {
                    ...fixtureSong,
                    id: 101,
                },

                {
                    ...fixtureSong,
                    id: 102,
                },
            ];

            const db = {
                execute: jest.fn()
                    .mockResolvedValue([
                        songs,
                    ]),
            };

            const reconciler = {
                evaluateTrack: jest.fn()
                    .mockResolvedValue({
                        genres: [],
                    }),
            };

            const summary =
                await processBatch({
                    db,
                    reconciler,
                    batchSize: 2,
                    logger: createLogger(),
                });

            expect(summary.attempted)
                .toBe(2);

            expect(reconciler.evaluateTrack)
                .toHaveBeenCalledTimes(2);
        }
    );
});