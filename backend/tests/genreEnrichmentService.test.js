const {
    normalizeGenres,
    createGenreEnrichmentService,
} = require(
    "../src/services/genreEnrichmentService"
);

const {
    calculateSimilarity,
} = require(
    "../src/services/recommendationService"
);


const ARTIST_MBID =
    "11111111-1111-4111-8111-111111111111";

const SECOND_ARTIST_MBID =
    "22222222-2222-4222-8222-222222222222";


const fixtureTrack = {
    spotifyId: "A".repeat(22),
    title: "Fixture Track",
    artistId: "B".repeat(22),
    artistName: "Fixture Artist",
    genres: [],
};


function mockResponse(data, status = 200) {
    return {
        ok: status >= 200 && status < 300,

        status,

        json: async () => data,
    };
}


function createTestService(fetchMock) {
    return createGenreEnrichmentService({
        fetchImpl: fetchMock,

        userAgent:
            "MusicVaultTest/1.0 (test fixture)",

        intervalMs: 0,
    });
}


describe("Genre Enrichment Service", () => {

    test("normalizes and deduplicates genre names", () => {
        const result = normalizeGenres([
            " Rock ",
            "rock",
            "ELECTRONIC",
            "",
            "   ",
            null,
            25,
        ]);

        expect(result).toEqual([
            "rock",
            "electronic",
        ]);
    });


    test("preserves populated genres without making an API request", async () => {
        const fetchMock = jest.fn();

        const service =
            createTestService(fetchMock);

        const result = await service.enrichTrack({
            ...fixtureTrack,
            genres: ["Electronic"],
        });

        expect(result.genres).toEqual([
            "electronic",
        ]);

        expect(fetchMock)
            .not
            .toHaveBeenCalled();
    });


    test("retrieves genres through a linked Spotify artist URL", async () => {
        const fetchMock = jest.fn()

            .mockResolvedValueOnce(
                mockResponse({
                    relations: [
                        {
                            artist: {
                                id: ARTIST_MBID,
                            },
                        },
                    ],
                })
            )

            .mockResolvedValueOnce(
                mockResponse({
                    genres: [
                        {
                            name: "Electronic",
                            count: 10,
                        },
                        {
                            name: "Techno",
                            count: 5,
                        },
                    ],
                })
            );

        const service =
            createTestService(fetchMock);

        const result =
            await service.enrichTrack(fixtureTrack);

        expect(result.genres).toEqual([
            "electronic",
            "techno",
        ]);

        expect(fetchMock)
            .toHaveBeenCalledTimes(2);

        const firstRequest =
            new URL(fetchMock.mock.calls[0][0]);

        expect(firstRequest.pathname)
            .toBe("/ws/2/url");

        expect(
            firstRequest.searchParams.get("resource")
        ).toBe(
            `https://open.spotify.com/artist/` +
            fixtureTrack.artistId
        );

        expect(
            fetchMock.mock.calls[0][1]
                .headers["User-Agent"]
        ).toBe(
            "MusicVaultTest/1.0 (test fixture)"
        );
    });


    test("reuses cached genres for another song by the same artist", async () => {
        const fetchMock = jest.fn()

            .mockResolvedValueOnce(
                mockResponse({
                    relations: [
                        {
                            artist: {
                                id: ARTIST_MBID,
                            },
                        },
                    ],
                })
            )

            .mockResolvedValueOnce(
                mockResponse({
                    genres: [
                        {
                            name: "electronic",
                            count: 10,
                        },
                    ],
                })
            );

        const service =
            createTestService(fetchMock);

        const firstTrack =
            await service.enrichTrack(fixtureTrack);

        const secondTrack =
            await service.enrichTrack({
                ...fixtureTrack,

                spotifyId: "C".repeat(22),

                title: "Second Fixture Track",
            });

        expect(firstTrack.genres).toEqual([
            "electronic",
        ]);

        expect(secondTrack.genres).toEqual([
            "electronic",
        ]);

        // No extra external request for the second song.
        expect(fetchMock)
            .toHaveBeenCalledTimes(2);
    });


    test("falls back to matching recording title and artist credit", async () => {
        const fetchMock = jest.fn()

            .mockResolvedValueOnce(
                mockResponse(null, 404)
            )

            .mockResolvedValueOnce(
                mockResponse({
                    count: 1,

                    recordings: [
                        {
                            title: fixtureTrack.title,
                            score: 100,

                            "artist-credit": [
                                {
                                    name:
                                        fixtureTrack.artistName,

                                    artist: {
                                        id: ARTIST_MBID,

                                        name:
                                            fixtureTrack.artistName,
                                    },
                                },
                            ],
                        },
                    ],
                })
            )

            .mockResolvedValueOnce(
                mockResponse({
                    genres: [
                        {
                            name: "rock",
                            count: 10,
                        },
                    ],
                })
            );

        const service =
            createTestService(fetchMock);

        const result =
            await service.enrichTrack(fixtureTrack);

        expect(result.genres).toEqual([
            "rock",
        ]);

        expect(fetchMock)
            .toHaveBeenCalledTimes(3);

        const searchRequest =
            new URL(fetchMock.mock.calls[1][0]);

        expect(searchRequest.pathname)
            .toBe("/ws/2/recording");
    });


    test("does not enrich ambiguous artist matches", async () => {
        const fetchMock = jest.fn()

            .mockResolvedValueOnce(
                mockResponse(null, 404)
            )

            .mockResolvedValueOnce(
                mockResponse({
                    count: 2,

                    recordings: [
                        {
                            title: fixtureTrack.title,
                            score: 100,

                            "artist-credit": [
                                {
                                    name:
                                        fixtureTrack.artistName,

                                    artist: {
                                        id: ARTIST_MBID,

                                        name:
                                            fixtureTrack.artistName,
                                    },
                                },
                            ],
                        },

                        {
                            title: fixtureTrack.title,
                            score: 100,

                            "artist-credit": [
                                {
                                    name:
                                        fixtureTrack.artistName,

                                    artist: {
                                        id: SECOND_ARTIST_MBID,

                                        name:
                                            fixtureTrack.artistName,
                                    },
                                },
                            ],
                        },
                    ],
                })
            );

        const service =
            createTestService(fetchMock);

        const result =
            await service.enrichTrack(fixtureTrack);

        expect(result.genres).toEqual([]);

        expect(fetchMock)
            .toHaveBeenCalledTimes(2);
    });


    test("leaves genres empty when MusicBrainz has no genre data", async () => {
        const fetchMock = jest.fn()

            .mockResolvedValueOnce(
                mockResponse({
                    relations: [
                        {
                            artist: {
                                id: ARTIST_MBID,
                            },
                        },
                    ],
                })
            )

            .mockResolvedValueOnce(
                mockResponse({
                    genres: [],
                })
            );

        const service =
            createTestService(fetchMock);

        const result =
            await service.enrichTrack(fixtureTrack);

        expect(result.genres).toEqual([]);
    });


    test("handles network failures without rejecting the song", async () => {
        const fetchMock = jest.fn()
            .mockRejectedValue(
                new Error("Network unavailable")
            );

        const service =
            createTestService(fetchMock);

        const result =
            await service.enrichTrack(fixtureTrack);

        expect(result).toEqual(fixtureTrack);
    });


    test("does not continue requesting metadata during rate-limit cooldown", async () => {
        const fetchMock = jest.fn()
            .mockResolvedValue(
                mockResponse({}, 503)
            );

        const service =
            createTestService(fetchMock);

        const firstResult =
            await service.enrichTrack(fixtureTrack);

        const secondResult =
            await service.enrichTrack({
                ...fixtureTrack,

                spotifyId: "D".repeat(22),

                artistId: "E".repeat(22),

                artistName: "Different Fixture Artist",
            });

        expect(firstResult.genres).toEqual([]);

        expect(secondResult.genres).toEqual([]);

        expect(fetchMock)
            .toHaveBeenCalledTimes(1);
    });


    test("enriched genres contribute to existing recommendation scores", async () => {
        const fetchMock = jest.fn()

            .mockResolvedValueOnce(
                mockResponse({
                    relations: [
                        {
                            artist: {
                                id: ARTIST_MBID,
                            },
                        },
                    ],
                })
            )

            .mockResolvedValueOnce(
                mockResponse({
                    genres: [
                        {
                            name: "electronic",
                            count: 10,
                        },
                    ],
                })
            );

        const service =
            createTestService(fetchMock);

        const candidate = {
            spotifyId: "F".repeat(22),
            artistId: "G".repeat(22),

            title: "Candidate Fixture Track",

            artistName: "Candidate Fixture Artist",

            genres: ["electronic"],
        };

        const scoreBefore =
            calculateSimilarity(
                fixtureTrack,
                candidate
            );

        const enrichedPreference =
            await service.enrichTrack(fixtureTrack);

        const scoreAfter =
            calculateSimilarity(
                enrichedPreference,
                candidate
            );

        expect(scoreAfter - scoreBefore)
            .toBe(25);
    });
});