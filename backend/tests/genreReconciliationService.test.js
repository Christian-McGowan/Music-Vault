const {
    createGenreVocabulary,
} = require(
    "../src/services/genreVocabularyService"
);

const {
    reconcileGenres,

    createGenreReconciliationService,
} = require(
    "../src/services/genreReconciliationService"
);

const {
    createGenreEnrichmentService,
} = require(
    "../src/services/genreEnrichmentService"
);


const vocabulary = createGenreVocabulary([
    "pop",
    "rock",
    "metal",
    "electronic",
    "techno",
    "k-pop",
    "j-pop",
    "hyperpop",
    "dance-pop",
    "symphonic metal",
]);


const track = {
    spotifyId: "A".repeat(22),

    artistId: "B".repeat(22),

    albumId: "C".repeat(22),

    title: "Fixture Song",

    artistName: "Fixture Artist",

    albumName: "Fixture Album",

    durationMs: 200000,

    genres: [],
};


function result(
    source,
    scope,
    genres,
    evidence = null
) {
    return {
        source,
        scope,
        genres,
        evidence,

        status: genres.length > 0
            ? "resolved"
            : "no-match",
    };
}


describe("Genre reconciliation", () => {

    test(
        "normalizes aliases and rejects nonmusical labels",

        () => {
            expect(
                vocabulary.validateGenres([
                    "Pop Music",
                    "pop",
                    "Korean Pop",
                    "adventure video game",
                    "music",
                ])
            ).toEqual([
                "pop",
                "k-pop",
            ]);
        }
    );


    test(
        "populates missing genres using the strongest provider",

        () => {
            const decision = reconcileGenres(
                [],

                [
                    result(
                        "musicbrainz",
                        "unknown",
                        ["j-pop"]
                    ),

                    result(
                        "itunes",
                        "track",
                        ["k-pop"],
                        { albumMatches: true }
                    ),
                ],

                vocabulary
            );

            expect(decision.genres)
                .toEqual(["k-pop"]);

            expect(decision.action)
                .toBe("filled");

            expect(decision.changed)
                .toBe(true);
        }
    );


    test(
        "prioritizes recording evidence over artist metadata",

        () => {
            const decision = reconcileGenres(
                ["j-pop", "k-pop"],

                [
                    result(
                        "wikidata",
                        "artist",
                        ["j-pop", "k-pop"]
                    ),

                    result(
                        "itunes",
                        "track",
                        ["k-pop"],
                        { albumMatches: true }
                    ),
                ],

                vocabulary
            );

            expect(decision.genres)
                .toEqual([
                    "k-pop",
                    "j-pop",
                ]);

            expect(decision.changed)
                .toBe(true);
        }
    );


    test(
        "uses provider agreement to reorder populated genres",

        () => {
            const decision = reconcileGenres(
                ["j-pop", "k-pop"],

                [
                    result(
                        "musicbrainz",
                        "unknown",
                        ["k-pop"]
                    ),

                    result(
                        "wikidata",
                        "artist",
                        ["j-pop", "k-pop"]
                    ),
                ],

                vocabulary
            );

            expect(decision.genres)
                .toEqual([
                    "k-pop",
                    "j-pop",
                ]);
        }
    );


    test(
        "uses supported Wikidata statements to reorder existing genres",

        () => {
            const decision = reconcileGenres(
                ["j-pop", "k-pop"],

                [
                    result(
                        "wikidata",
                        "artist",

                        ["k-pop", "j-pop"],

                        [
                            {
                                genre: "k-pop",
                                referenced: true,
                                preferred: false,
                                evidenceScore: 1,
                            },

                            {
                                genre: "j-pop",
                                referenced: false,
                                preferred: false,
                                evidenceScore: 0,
                            },
                        ]
                    ),
                ],

                vocabulary
            );

            expect(decision.genres)
                .toEqual([
                    "k-pop",
                    "j-pop",
                ]);

            expect(decision.changed)
                .toBe(true);
        }
    );


    test(
        "preserves existing genres when only weak conflicting metadata exists",

        () => {
            const decision = reconcileGenres(
                ["metal"],

                [
                    result(
                        "musicbrainz",
                        "unknown",
                        ["electronic"]
                    ),
                ],

                vocabulary
            );

            expect(decision.genres)
                .toEqual(["metal"]);

            expect(decision.changed)
                .toBe(false);
        }
    );


    test(
        "preserves existing genres when recording providers disagree",

        () => {
            const decision = reconcileGenres(
                ["hyperpop"],

                [
                    result(
                        "wikidata",
                        "track",
                        ["rock"]
                    ),

                    result(
                        "itunes",
                        "track",
                        ["pop"],
                        { albumMatches: true }
                    ),
                ],

                vocabulary
            );

            expect(decision.action)
                .toBe("conflict");

            expect(decision.genres)
                .toEqual(["hyperpop"]);
        }
    );


    test(
        "supports explicitly enabled replacement when two recording providers agree",

        () => {
            const decision = reconcileGenres(
                ["j-pop", "pop"],

                [
                    result(
                        "wikidata",
                        "track",
                        ["k-pop"]
                    ),

                    result(
                        "itunes",
                        "track",
                        ["k-pop"],
                        { albumMatches: true }
                    ),
                ],

                vocabulary,

                {
                    allowReplacement: true,
                }
            );

            expect(decision.action)
                .toBe("replaced");

            expect(decision.genres)
                .toEqual(["k-pop"]);
        }
    );


    test(
        "does not remove existing genres without replacement permission",

        () => {
            const decision = reconcileGenres(
                ["metal", "symphonic metal"],

                [
                    result(
                        "wikidata",
                        "track",
                        ["metal"]
                    ),

                    result(
                        "itunes",
                        "track",
                        ["metal"],
                        { albumMatches: true }
                    ),
                ],

                vocabulary
            );

            expect(decision.genres)
                .toEqual([
                    "metal",
                    "symphonic metal",
                ]);

            expect(decision.changed)
                .toBe(false);
        }
    );


    test(
        "continues using other providers when MusicBrainz fails",

        async () => {
            const primary = jest.fn()
                .mockRejectedValue(
                    new Error("Service unavailable")
                );

            const secondary = jest.fn()
                .mockResolvedValue(
                    result(
                        "wikidata",
                        "artist",
                        ["techno"]
                    )
                );

            const third = jest.fn()
                .mockResolvedValue(
                    result(
                        "itunes",
                        "track",
                        ["electronic"],
                        { albumMatches: true }
                    )
                );

            const service =
                createGenreReconciliationService({
                    vocabulary,

                    providers: [
                        {
                            name: "musicbrainz",
                            lookup: primary,
                        },

                        {
                            name: "wikidata",
                            lookup: secondary,
                        },

                        {
                            name: "itunes",
                            lookup: third,
                        },
                    ],
                });

            const decision =
                await service.evaluateTrack(track);

            expect(decision.genres)
                .toEqual(["electronic"]);

            expect(primary)
                .toHaveBeenCalledTimes(1);

            expect(secondary)
                .toHaveBeenCalledTimes(1);

            expect(third)
                .toHaveBeenCalledTimes(1);
        }
    );


    test(
        "preserves genres when all providers are unavailable",

        async () => {
            const service =
                createGenreReconciliationService({
                    vocabulary,

                    providers: [
                        {
                            name: "musicbrainz",

                            lookup: jest.fn()
                                .mockRejectedValue(
                                    new Error("Unavailable")
                                ),
                        },

                        {
                            name: "wikidata",

                            lookup: jest.fn()
                                .mockResolvedValue({
                                    genres: [],
                                    status: "deferred",
                                }),
                        },

                        {
                            name: "itunes",

                            lookup: jest.fn()
                                .mockResolvedValue({
                                    genres: [],
                                    status: "no-match",
                                }),
                        },
                    ],
                });

            const decision =
                await service.evaluateTrack({
                    ...track,
                    genres: ["metal"],
                });

            expect(decision.genres)
                .toEqual(["metal"]);

            expect(decision.action)
                .toBe("deferred");

            expect(decision.changed)
                .toBe(false);
        }
    );


    test(
        "integrates reconciliation with the existing enrichment coordinator",

        async () => {
            const primary = {
                enrichTrack: jest.fn(),
            };

            const reconciler = {
                evaluateTrack: jest.fn()
                    .mockResolvedValue({
                        genres: ["hyperpop"],
                    }),
            };

            const service =
                createGenreEnrichmentService({
                    primaryService: primary,

                    reconciliationService:
                        reconciler,

                    reconciliationEnabled: true,

                    fallbackOnly: false,
                });

            const enriched =
                await service.enrichTrack(track);

            expect(enriched.genres)
                .toEqual(["hyperpop"]);

            expect(reconciler.evaluateTrack)
                .toHaveBeenCalledTimes(1);

            expect(primary.enrichTrack)
                .not.toHaveBeenCalled();
        }
    );
});