const {
    createGenreEnrichmentService,
} = require(
    "../src/services/genreEnrichmentService"
);


const fixtureTrack = {
    spotifyId: "A".repeat(22),

    artistId: "B".repeat(22),

    title: "Fixture Track",

    artistName: "Fixture Artist",

    genres: [],
};


function mockProvider(genres) {
    return {
        enrichTrack:
            jest.fn().mockImplementation(
                async track => ({
                    ...track,

                    genres,
                })
            ),
    };
}


describe("Genre Provider Fallback", () => {

    test(
        "uses MusicBrainz without calling Wikidata when genres are found",

        async () => {
            const primary =
                mockProvider(["rock"]);

            const fallback =
                mockProvider(["electronic"]);

            const service =
                createGenreEnrichmentService({
                    primaryService: primary,

                    fallbackService: fallback,

                    fallbackEnabled: true,
                });

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres)
                .toEqual(["rock"]);

            expect(primary.enrichTrack)
                .toHaveBeenCalledTimes(1);

            expect(fallback.enrichTrack)
                .not
                .toHaveBeenCalled();
        }
    );


    test(
        "uses Wikidata when MusicBrainz returns no genres",

        async () => {
            const primary =
                mockProvider([]);

            const fallback =
                mockProvider(["techno"]);

            const service =
                createGenreEnrichmentService({
                    primaryService: primary,

                    fallbackService: fallback,

                    fallbackEnabled: true,
                });

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres)
                .toEqual(["techno"]);

            expect(primary.enrichTrack)
                .toHaveBeenCalledTimes(1);

            expect(fallback.enrichTrack)
                .toHaveBeenCalledTimes(1);
        }
    );


    test(
        "uses Wikidata when the primary provider throws an error",

        async () => {
            const primary = {
                enrichTrack:
                    jest.fn().mockRejectedValue(
                        new Error(
                            "Primary API unavailable"
                        )
                    ),
            };

            const fallback =
                mockProvider(["metal"]);

            const service =
                createGenreEnrichmentService({
                    primaryService: primary,

                    fallbackService: fallback,

                    fallbackEnabled: true,
                });

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres)
                .toEqual(["metal"]);
        }
    );


    test(
        "preserves populated genres without contacting either provider",

        async () => {
            const primary =
                mockProvider(["rock"]);

            const fallback =
                mockProvider(["techno"]);

            const service =
                createGenreEnrichmentService({
                    primaryService: primary,

                    fallbackService: fallback,

                    fallbackEnabled: true,
                });

            const result =
                await service.enrichTrack({
                    ...fixtureTrack,

                    genres: ["metal"],
                });

            expect(result.genres)
                .toEqual(["metal"]);

            expect(primary.enrichTrack)
                .not
                .toHaveBeenCalled();

            expect(fallback.enrichTrack)
                .not
                .toHaveBeenCalled();
        }
    );


    test(
        "supports Wikidata-only backfill mode",

        async () => {
            const primary =
                mockProvider(["rock"]);

            const fallback =
                mockProvider(["electronic"]);

            const service =
                createGenreEnrichmentService({
                    primaryService: primary,

                    fallbackService: fallback,

                    fallbackEnabled: true,

                    fallbackOnly: true,
                });

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres)
                .toEqual(["electronic"]);

            expect(primary.enrichTrack)
                .not
                .toHaveBeenCalled();

            expect(fallback.enrichTrack)
                .toHaveBeenCalledTimes(1);
        }
    );


    test(
        "does not contact Wikidata when the fallback is disabled",

        async () => {
            const primary =
                mockProvider([]);

            const fallback =
                mockProvider(["rock"]);

            const service =
                createGenreEnrichmentService({
                    primaryService: primary,

                    fallbackService: fallback,

                    fallbackEnabled: false,
                });

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres)
                .toEqual([]);

            expect(fallback.enrichTrack)
                .not
                .toHaveBeenCalled();
        }
    );


    test(
        "allows song persistence when both providers fail",

        async () => {
            const primary =
                mockProvider([]);

            const fallback = {
                enrichTrack:
                    jest.fn().mockRejectedValue(
                        new Error(
                            "Secondary API unavailable"
                        )
                    ),
            };

            const service =
                createGenreEnrichmentService({
                    primaryService: primary,

                    fallbackService: fallback,

                    fallbackEnabled: true,
                });

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result).toEqual(
                fixtureTrack
            );
        }
    );
});