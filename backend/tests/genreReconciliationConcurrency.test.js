const {
    createGenreVocabulary,
} = require(
    "../src/services/genreVocabularyService"
);

const {
    createGenreReconciliationService,
} = require(
    "../src/services/genreReconciliationService"
);


// --------------------------------------------------
// Fictional test fixtures
// --------------------------------------------------

const vocabulary = createGenreVocabulary([
    "pop",
    "rock",
    "alternative rock",
    "metal",
    "electronic",
    "techno",
    "k-pop",
    "j-pop",
]);


const firstTrack = {
    spotifyId: "A".repeat(22),

    artistId: "B".repeat(22),

    albumId: "C".repeat(22),

    title: "Fixture Song",

    artistName: "Fixture Artist",

    albumName: "Fixture Album",

    durationMs: 200000,

    genres: [],
};


const secondTrack = {
    ...firstTrack,

    spotifyId: "D".repeat(22),

    title: "Second Fixture Song",
};


// --------------------------------------------------
// Test utilities
// --------------------------------------------------

function createDeferredPromise() {
    let resolve;
    let reject;

    const promise = new Promise(
        (resolvePromise, rejectPromise) => {
            resolve = resolvePromise;

            reject = rejectPromise;
        }
    );

    return {
        promise,
        resolve,
        reject,
    };
}


function flushAsyncWork() {
    return new Promise(resolve => {
        setImmediate(resolve);
    });
}


function providerResult(
    genres,
    scope = "artist",
    evidence = null
) {
    return {
        genres,
        scope,
        evidence,

        status: genres.length > 0
            ? "resolved"
            : "no-match",
    };
}


// --------------------------------------------------
// Production reconciliation integration tests
// --------------------------------------------------

describe("Concurrent genre reconciliation", () => {

    test(
        "starts all three providers before any provider completes",

        async () => {
            const musicBrainzPending =
                createDeferredPromise();

            const wikidataPending =
                createDeferredPromise();

            const itunesPending =
                createDeferredPromise();


            const musicBrainz = jest.fn()
                .mockReturnValue(
                    musicBrainzPending.promise
                );

            const wikidata = jest.fn()
                .mockReturnValue(
                    wikidataPending.promise
                );

            const itunes = jest.fn()
                .mockReturnValue(
                    itunesPending.promise
                );


            const service =
                createGenreReconciliationService({
                    vocabulary,

                    providers: [
                        {
                            name: "musicbrainz",

                            lookup: musicBrainz,
                        },

                        {
                            name: "wikidata",

                            lookup: wikidata,
                        },

                        {
                            name: "itunes",

                            lookup: itunes,
                        },
                    ],
                });


            const evaluation =
                service.evaluateTrack(
                    firstTrack
                );


            try {
                await flushAsyncWork();

                expect(musicBrainz)
                    .toHaveBeenCalledTimes(1);

                expect(wikidata)
                    .toHaveBeenCalledTimes(1);

                expect(itunes)
                    .toHaveBeenCalledTimes(1);

            } finally {
                musicBrainzPending.resolve(
                    providerResult(
                        ["rock"],
                        "unknown"
                    )
                );

                wikidataPending.resolve(
                    providerResult(
                        ["alternative rock"],
                        "artist"
                    )
                );

                itunesPending.resolve(
                    providerResult(
                        ["rock"],
                        "track",

                        {
                            albumMatches: true,
                        }
                    )
                );

                await evaluation;
            }


            const decision =
                await evaluation;

            expect(decision.action)
                .toBe("filled");

            expect(decision.genres)
                .toEqual(["rock"]);
        }
    );


    test(
        "preserves successful provider evidence when another provider fails",

        async () => {
            const service =
                createGenreReconciliationService({
                    vocabulary,

                    providers: [
                        {
                            name: "musicbrainz",

                            lookup: jest.fn()
                                .mockRejectedValue(
                                    new Error(
                                        "HTTP 503"
                                    )
                                ),
                        },

                        {
                            name: "wikidata",

                            lookup: jest.fn()
                                .mockResolvedValue(
                                    providerResult(
                                        ["pop"],
                                        "artist"
                                    )
                                ),
                        },

                        {
                            name: "itunes",

                            lookup: jest.fn()
                                .mockResolvedValue(
                                    providerResult(
                                        ["pop"],
                                        "track",

                                        {
                                            albumMatches: true,
                                        }
                                    )
                                ),
                        },
                    ],
                });


            const decision =
                await service.evaluateTrack(
                    firstTrack
                );

            expect(decision.genres)
                .toEqual(["pop"]);

            expect(decision.action)
                .toBe("filled");

            expect(decision.providers[0])
                .toMatchObject({
                    source: "musicbrainz",

                    status: "deferred",

                    genres: [],
                });

            expect(decision.providers[2])
                .toMatchObject({
                    source: "itunes",

                    scope: "track",

                    genres: ["pop"],
                });
        }
    );


    test(
        "preserves configured provider order when responses finish out of order",

        async () => {
            const firstPending =
                createDeferredPromise();

            const secondPending =
                createDeferredPromise();

            const thirdPending =
                createDeferredPromise();


            const service =
                createGenreReconciliationService({
                    vocabulary,

                    providers: [
                        {
                            name: "musicbrainz",

                            lookup: () =>
                                firstPending.promise,
                        },

                        {
                            name: "wikidata",

                            lookup: () =>
                                secondPending.promise,
                        },

                        {
                            name: "itunes",

                            lookup: () =>
                                thirdPending.promise,
                        },
                    ],
                });


            const evaluation =
                service.evaluateTrack(
                    firstTrack
                );

            await flushAsyncWork();


            // Intentionally complete the third
            // provider before the first and second.

            thirdPending.resolve(
                providerResult(
                    ["metal"],
                    "track",

                    {
                        albumMatches: true,
                    }
                )
            );

            firstPending.resolve(
                providerResult(
                    ["metal"],
                    "unknown"
                )
            );

            secondPending.resolve(
                providerResult(
                    ["metal"],
                    "artist"
                )
            );


            const decision =
                await evaluation;

            expect(
                decision.providers.map(
                    provider => provider.source
                )
            ).toEqual([
                "musicbrainz",
                "wikidata",
                "itunes",
            ]);

            expect(decision.genres)
                .toEqual(["metal"]);
        }
    );


    test(
        "processes separate tracks sequentially within the same service instance",

        async () => {
            const firstPending =
                createDeferredPromise();


            const lookup = jest.fn(
                track => {
                    if (
                        track.spotifyId ===
                        firstTrack.spotifyId
                    ) {
                        return firstPending.promise;
                    }

                    return Promise.resolve(
                        providerResult(
                            ["electronic"],
                            "track",

                            {
                                albumMatches: true,
                            }
                        )
                    );
                }
            );


            const service =
                createGenreReconciliationService({
                    vocabulary,

                    providers: [
                        {
                            name: "itunes",

                            lookup,
                        },
                    ],
                });


            const firstEvaluation =
                service.evaluateTrack(
                    firstTrack
                );

            const secondEvaluation =
                service.evaluateTrack(
                    secondTrack
                );


            try {
                await flushAsyncWork();

                expect(lookup)
                    .toHaveBeenCalledTimes(1);

                expect(lookup)
                    .toHaveBeenCalledWith(
                        expect.objectContaining({
                            spotifyId:
                                firstTrack.spotifyId,
                        })
                    );

            } finally {
                firstPending.resolve(
                    providerResult(
                        ["rock"],
                        "track",

                        {
                            albumMatches: true,
                        }
                    )
                );

                await Promise.all([
                    firstEvaluation,

                    secondEvaluation,
                ]);
            }


            const firstDecision =
                await firstEvaluation;

            const secondDecision =
                await secondEvaluation;

            expect(lookup)
                .toHaveBeenCalledTimes(2);

            expect(lookup)
                .toHaveBeenLastCalledWith(
                    expect.objectContaining({
                        spotifyId:
                            secondTrack.spotifyId,
                    })
                );

            expect(firstDecision.genres)
                .toEqual(["rock"]);

            expect(secondDecision.genres)
                .toEqual(["electronic"]);
        }
    );


    test(
        "continues processing subsequent tracks after a reconciliation error",

        async () => {
            const temporaryVocabulary = {
                validateGenres: jest.fn()

                    .mockImplementationOnce(() => {
                        throw new Error(
                            "Temporary vocabulary failure"
                        );
                    })

                    .mockImplementation(
                        genres =>
                            vocabulary.validateGenres(
                                genres
                            )
                    ),
            };


            const lookup = jest.fn()
                .mockResolvedValue(
                    providerResult(
                        ["techno"],
                        "track",

                        {
                            albumMatches: true,
                        }
                    )
                );


            const service =
                createGenreReconciliationService({
                    vocabulary:
                        temporaryVocabulary,

                    providers: [
                        {
                            name: "itunes",

                            lookup,
                        },
                    ],
                });


            await expect(
                service.evaluateTrack(
                    firstTrack
                )
            ).rejects.toThrow(
                "Temporary vocabulary failure"
            );


            const decision =
                await service.evaluateTrack(
                    secondTrack
                );

            expect(decision.genres)
                .toEqual(["techno"]);

            expect(decision.action)
                .toBe("filled");

            expect(lookup)
                .toHaveBeenCalledTimes(2);
        }
    );
});