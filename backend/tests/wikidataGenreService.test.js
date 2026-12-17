const {
    buildArtistGenreQuery,
    createWikidataGenreService,
} = require(
    "../src/services/wikidataGenreService"
);


// --------------------------------------------------
// Test fixtures
// --------------------------------------------------

const ARTIST_URI =
    "http://www.wikidata.org/entity/Q999999999";

const SECOND_ARTIST_URI =
    "http://www.wikidata.org/entity/Q999999998";

const NORMAL_RANK =
    "http://wikiba.se/ontology#NormalRank";


const fixtureTrack = {
    spotifyId: "A".repeat(22),

    artistId: "B".repeat(22),

    title: "Fixture Track",

    artistName: "Fixture Artist",

    genres: [],
};


// --------------------------------------------------
// Mock response helpers
// --------------------------------------------------

function binding(
    artistUri,
    genre,
    {
        rank = NORMAL_RANK,
        referenced = false,
    } = {}
) {
    const row = {
        artist: {
            type: "uri",

            value: artistUri,
        },
    };

    if (genre !== undefined) {
        row.genreLabel = {
            type: "literal",

            value: genre,
        };

        row.rank = {
            type: "uri",

            value: rank,
        };

        row.referenced = {
            type: "literal",

            value: String(referenced),
        };
    }

    return row;
}


function mockResponse(
    bindings,
    status = 200
) {
    return {
        ok:
            status >= 200 &&
            status < 300,

        status,

        headers: {
            get: () => null,
        },

        json: async () => ({
            results: {
                bindings,
            },
        }),
    };
}


function createTestService(fetchMock) {
    return createWikidataGenreService({
        fetchImpl: fetchMock,

        userAgent:
            "MusicVaultTest/1.0 (test fixture)",

        intervalMs: 0,

        // Explicitly test artist-level behavior.
        // Recording-first behavior is covered in
        // wikidataGenreAccuracy.test.js.

        trackFirst: false,
    });
}


// --------------------------------------------------
// Wikidata Genre Service tests
// --------------------------------------------------

describe("Wikidata Genre Service", () => {

    // ----------------------------------------------
    // Test 1: Query construction
    // ----------------------------------------------

    test(
        "constructs a query using a valid artist identifier",

        () => {
            const query =
                buildArtistGenreQuery(
                    fixtureTrack.artistId
                );

            // Verify exact artist identifier matching.

            expect(query)
                .toContain("wdt:P1902");

            expect(query)
                .toContain(
                    fixtureTrack.artistId
                );

            // Verify statement-based genre retrieval.

            expect(query)
                .toContain(
                    "?artist p:P136 ?statement"
                );

            expect(query)
                .toContain(
                    "?statement ps:P136 ?genre"
                );

            // Verify evidence-ranking support.

            expect(query)
                .toContain(
                    "wikibase:rank"
                );

            expect(query)
                .toContain(
                    "prov:wasDerivedFrom"
                );

            // Verify deprecated statements are excluded.

            expect(query)
                .toContain(
                    "?rank != wikibase:DeprecatedRank"
                );

            // Verify invalid identifiers are rejected.

            expect(() =>
                buildArtistGenreQuery(
                    "invalid-identifier"
                )
            ).toThrow(
                "Invalid Spotify artist identifier."
            );
        }
    );


    // ----------------------------------------------
    // Test 2: Genre retrieval and normalization
    // ----------------------------------------------

    test(
        "retrieves and normalizes genres for one matched artist",

        async () => {
            const fetchMock =
                jest.fn().mockResolvedValue(
                    mockResponse([
                        binding(
                            ARTIST_URI,

                            " Electronic "
                        ),

                        binding(
                            ARTIST_URI,

                            "electronic"
                        ),

                        binding(
                            ARTIST_URI,

                            "Techno"
                        ),
                    ])
                );

            const service =
                createTestService(fetchMock);

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres).toEqual([
                "electronic",

                "techno",
            ]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(1);
        }
    );


    // ----------------------------------------------
    // Test 3: Ambiguous identity protection
    // ----------------------------------------------

    test(
        "rejects ambiguous artist matches",

        async () => {
            const fetchMock =
                jest.fn().mockResolvedValue(
                    mockResponse([
                        binding(
                            ARTIST_URI,

                            "rock"
                        ),

                        binding(
                            SECOND_ARTIST_URI,

                            "electronic"
                        ),
                    ])
                );

            const service =
                createTestService(fetchMock);

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres)
                .toEqual([]);
        }
    );


    // ----------------------------------------------
    // Test 4: Artist-level cache reuse
    // ----------------------------------------------

    test(
        "reuses successful artist metadata for another song",

        async () => {
            const fetchMock =
                jest.fn().mockResolvedValue(
                    mockResponse([
                        binding(
                            ARTIST_URI,

                            "metal"
                        ),
                    ])
                );

            const service =
                createTestService(fetchMock);

            const firstResult =
                await service.enrichTrack(
                    fixtureTrack
                );

            const secondResult =
                await service.enrichTrack({
                    ...fixtureTrack,

                    spotifyId:
                        "C".repeat(22),

                    title:
                        "Second Fixture Track",
                });

            expect(firstResult.genres)
                .toEqual(["metal"]);

            expect(secondResult.genres)
                .toEqual(["metal"]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(1);
        }
    );


    // ----------------------------------------------
    // Test 5: Missing metadata handling
    // ----------------------------------------------

    test(
        "handles missing genre metadata without inventing a genre",

        async () => {
            const fetchMock =
                jest.fn().mockResolvedValue(
                    mockResponse([
                        binding(ARTIST_URI),
                    ])
                );

            const service =
                createTestService(fetchMock);

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres)
                .toEqual([]);
        }
    );


    // ----------------------------------------------
    // Test 6: HTTP 503 cooldown behavior
    // ----------------------------------------------

    test(
        "stops external requests during an HTTP 503 cooldown",

        async () => {
            const fetchMock =
                jest.fn().mockResolvedValue(
                    mockResponse([], 503)
                );

            const service =
                createTestService(fetchMock);

            const firstResult =
                await service.enrichTrack(
                    fixtureTrack
                );

            const secondResult =
                await service.enrichTrack({
                    ...fixtureTrack,

                    artistId:
                        "D".repeat(22),

                    spotifyId:
                        "E".repeat(22),

                    artistName:
                        "Second Fixture Artist",
                });

            expect(firstResult.genres)
                .toEqual([]);

            expect(secondResult.genres)
                .toEqual([]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(1);
        }
    );
});