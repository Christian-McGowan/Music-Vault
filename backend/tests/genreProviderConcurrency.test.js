const {
    collectProviderResults,
} = require(
    "../src/services/genreProviderConcurrency"
);


// --------------------------------------------------
// Test fixtures
// --------------------------------------------------

const providers = [
    {
        name: "musicbrainz",
    },

    {
        name: "wikidata",
    },

    {
        name: "itunes",
    },
];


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


function providerResult(
    source,
    genres = []
) {
    return {
        source,
        genres,
        status: "resolved",
    };
}


function providerFailure(provider, error) {
    return {
        source: provider.name,

        genres: [],

        status: "deferred",

        reason: error.message,
    };
}


// --------------------------------------------------
// Tests
// --------------------------------------------------

describe("Concurrent genre providers", () => {

    test(
        "starts every provider before any provider completes",

        async () => {
            const pending = providers.map(
                () => createDeferredPromise()
            );

            const evaluateProvider = jest.fn()
                .mockImplementation(provider => {
                    const index = providers.findIndex(
                        item => item.name === provider.name
                    );

                    return pending[index].promise;
                });

            const resultPromise =
                collectProviderResults({
                    providers,

                    evaluateProvider,

                    handleFailure: providerFailure,
                });

            await Promise.resolve();

            expect(evaluateProvider)
                .toHaveBeenCalledTimes(3);

            pending[0].resolve(
                providerResult(
                    "musicbrainz",
                    ["rock"]
                )
            );

            pending[1].resolve(
                providerResult(
                    "wikidata",
                    ["alternative rock"]
                )
            );

            pending[2].resolve(
                providerResult(
                    "itunes",
                    ["rock"]
                )
            );

            const results =
                await resultPromise;

            expect(results)
                .toHaveLength(3);
        }
    );


    test(
        "preserves provider order regardless of completion order",

        async () => {
            const pending = providers.map(
                () => createDeferredPromise()
            );

            const resultPromise =
                collectProviderResults({
                    providers,

                    evaluateProvider: provider => {
                        const index =
                            providers.findIndex(
                                item =>
                                    item.name === provider.name
                            );

                        return pending[index].promise;
                    },

                    handleFailure: providerFailure,
                });

            pending[2].resolve(
                providerResult(
                    "itunes",
                    ["pop"]
                )
            );

            pending[0].resolve(
                providerResult(
                    "musicbrainz",
                    ["dance-pop"]
                )
            );

            pending[1].resolve(
                providerResult(
                    "wikidata",
                    ["pop"]
                )
            );

            const results =
                await resultPromise;

            expect(
                results.map(result => result.source)
            ).toEqual([
                "musicbrainz",
                "wikidata",
                "itunes",
            ]);
        }
    );


    test(
        "preserves successful results when one provider fails",

        async () => {
            const evaluateProvider = jest.fn(
                async provider => {
                    if (
                        provider.name === "musicbrainz"
                    ) {
                        throw new Error(
                            "HTTP 503"
                        );
                    }

                    return providerResult(
                        provider.name,
                        ["electronic"]
                    );
                }
            );

            const results =
                await collectProviderResults({
                    providers,

                    evaluateProvider,

                    handleFailure: providerFailure,
                });

            expect(results[0]).toEqual({
                source: "musicbrainz",

                genres: [],

                status: "deferred",

                reason: "HTTP 503",
            });

            expect(results[1].genres)
                .toEqual(["electronic"]);

            expect(results[2].genres)
                .toEqual(["electronic"]);
        }
    );


    test(
        "handles synchronous provider exceptions",

        async () => {
            const results =
                await collectProviderResults({
                    providers,

                    evaluateProvider: provider => {
                        if (
                            provider.name === "wikidata"
                        ) {
                            throw new Error(
                                "Provider unavailable"
                            );
                        }

                        return providerResult(
                            provider.name,
                            ["metal"]
                        );
                    },

                    handleFailure: providerFailure,
                });

            expect(results[1].status)
                .toBe("deferred");

            expect(results[0].genres)
                .toEqual(["metal"]);

            expect(results[2].genres)
                .toEqual(["metal"]);
        }
    );


    test(
        "returns deferred results when all providers fail",

        async () => {
            const results =
                await collectProviderResults({
                    providers,

                    evaluateProvider: async () => {
                        throw new Error(
                            "Service unavailable"
                        );
                    },

                    handleFailure: providerFailure,
                });

            expect(results)
                .toHaveLength(3);

            expect(
                results.every(
                    result =>
                        result.status === "deferred"
                )
            ).toBe(true);

            expect(
                results.every(
                    result =>
                        result.genres.length === 0
                )
            ).toBe(true);
        }
    );


    test(
        "calls every configured provider exactly once",

        async () => {
            const evaluateProvider = jest.fn(
                async provider =>
                    providerResult(
                        provider.name,
                        ["techno"]
                    )
            );

            await collectProviderResults({
                providers,

                evaluateProvider,

                handleFailure: providerFailure,
            });

            expect(evaluateProvider)
                .toHaveBeenCalledTimes(3);

            for (const provider of providers) {
                expect(evaluateProvider)
                    .toHaveBeenCalledWith(provider);
            }
        }
    );


    test(
        "does not invoke disabled or unconfigured providers",

        async () => {
            const evaluateProvider = jest.fn(
                async provider =>
                    providerResult(
                        provider.name,
                        ["rock"]
                    )
            );

            const results =
                await collectProviderResults({
                    providers: [
                        {
                            name: "itunes",
                        },
                    ],

                    evaluateProvider,

                    handleFailure: providerFailure,
                });

            expect(evaluateProvider)
                .toHaveBeenCalledTimes(1);

            expect(results)
                .toHaveLength(1);

            expect(results[0].source)
                .toBe("itunes");
        }
    );


    test(
        "returns an empty array when no providers are configured",

        async () => {
            const evaluateProvider = jest.fn();

            const results =
                await collectProviderResults({
                    providers: [],

                    evaluateProvider,

                    handleFailure: providerFailure,
                });

            expect(results)
                .toEqual([]);

            expect(evaluateProvider)
                .not.toHaveBeenCalled();
        }
    );


    test(
        "rejects duplicate provider configurations",

        async () => {
            await expect(
                collectProviderResults({
                    providers: [
                        {
                            name: "itunes",
                        },

                        {
                            name: "itunes",
                        },
                    ],

                    evaluateProvider: jest.fn(),

                    handleFailure: providerFailure,
                })
            ).rejects.toThrow(
                "Duplicate genre provider"
            );
        }
    );


    test(
        "preserves provider evidence for reconciliation",

        async () => {
            const evidence = {
                matchMethod: "title-artist-duration",

                albumMatches: true,

                durationDifference: 1,
            };

            const results =
                await collectProviderResults({
                    providers: [
                        {
                            name: "itunes",
                        },
                    ],

                    evaluateProvider: async () => ({
                        source: "itunes",

                        scope: "track",

                        status: "resolved",

                        genres: ["pop"],

                        evidence,
                    }),

                    handleFailure: providerFailure,
                });

            expect(results[0].evidence)
                .toEqual(evidence);

            expect(results[0].scope)
                .toBe("track");
        }
    );
});