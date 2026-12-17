const {
    createGenreEnrichmentService,
} = require(
    "../src/services/genreEnrichmentService"
);


const ARTIST_MBID =
    "11111111-1111-4111-8111-111111111111";

const RECORDING_MBID =
    "22222222-2222-4222-8222-222222222222";

const RELEASE_GROUP_MBID =
    "33333333-3333-4333-8333-333333333333";


const fixtureTrack = {
    spotifyId: "A".repeat(22),

    artistId: "B".repeat(22),

    title: "Fixture Track",

    artistName: "Fixture Artist",

    albumName: "Fixture Album",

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


function emptySearchResponse() {
    return mockResponse({
        count: 0,

        recordings: [],
    });
}


function recordingRelationshipResponse() {
    return mockResponse({
        relations: [
            {
                recording: {
                    id: RECORDING_MBID,
                },
            },
        ],
    });
}


describe("Genre Enrichment Fallbacks", () => {

    test(
        "uses the Spotify track URL when artist and recording searches fail",

        async () => {

            const fetchMock = jest.fn()

                // Spotify artist URL not found.
                .mockResolvedValueOnce(
                    mockResponse(null, 404)
                )

                // Recording search has no matches.
                .mockResolvedValueOnce(
                    emptySearchResponse()
                )

                // Spotify track URL has a relationship.
                .mockResolvedValueOnce(
                    recordingRelationshipResponse()
                )

                // Recording contains genres.
                .mockResolvedValueOnce(
                    mockResponse({
                        id: RECORDING_MBID,

                        genres: [
                            {
                                name: "Electronic",
                                count: 10,
                            },
                        ],
                    })
                );

            const service =
                createTestService(fetchMock);

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres).toEqual([
                "electronic",
            ]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(4);

            const trackUrlRequest =
                new URL(
                    fetchMock.mock.calls[2][0]
                );

            expect(
                trackUrlRequest.searchParams.get(
                    "resource"
                )
            ).toBe(
                `https://open.spotify.com/track/` +
                fixtureTrack.spotifyId
            );

            expect(
                trackUrlRequest.searchParams.get(
                    "inc"
                )
            ).toBe("recording-rels");
        }
    );


    test(
        "searches multiple artist-credit fields",

        async () => {

            const fetchMock = jest.fn()

                .mockResolvedValueOnce(
                    mockResponse(null, 404)
                )

                .mockResolvedValueOnce(
                    mockResponse({
                        count: 1,

                        recordings: [
                            {
                                id: RECORDING_MBID,

                                title:
                                    fixtureTrack.title,

                                score: 100,

                                "artist-credit": [
                                    {
                                        name:
                                            fixtureTrack.artistName,

                                        artist: {
                                            id:
                                                ARTIST_MBID,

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
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres).toEqual([
                "rock",
            ]);

            const searchRequest =
                new URL(
                    fetchMock.mock.calls[1][0]
                );

            const query =
                searchRequest.searchParams.get(
                    "query"
                );

            expect(query).toContain("artist:");

            expect(query).toContain("artistname:");

            expect(query).toContain("creditname:");
        }
    );


    test(
        "tries recording genres when a linked artist has no genres",

        async () => {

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

                // Artist has no genres.
                .mockResolvedValueOnce(
                    mockResponse({
                        genres: [],
                    })
                )

                // Match the recording to the known artist.
                .mockResolvedValueOnce(
                    mockResponse({
                        count: 1,

                        recordings: [
                            {
                                id: RECORDING_MBID,

                                title:
                                    fixtureTrack.title,

                                score: 100,

                                "artist-credit": [
                                    {
                                        name:
                                            fixtureTrack.artistName,

                                        artist: {
                                            id:
                                                ARTIST_MBID,

                                            name:
                                                fixtureTrack.artistName,
                                        },
                                    },
                                ],
                            },
                        ],
                    })
                )

                // Retrieve recording-specific genres.
                .mockResolvedValueOnce(
                    mockResponse({
                        genres: [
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
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres).toEqual([
                "techno",
            ]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(4);
        }
    );


    test(
        "uses matching release-group genres when recording genres are unavailable",

        async () => {

            const fetchMock = jest.fn()

                .mockResolvedValueOnce(
                    mockResponse(null, 404)
                )

                .mockResolvedValueOnce(
                    emptySearchResponse()
                )

                .mockResolvedValueOnce(
                    recordingRelationshipResponse()
                )

                .mockResolvedValueOnce(
                    mockResponse({
                        genres: [],

                        "release-groups": [
                            {
                                id:
                                    RELEASE_GROUP_MBID,

                                title:
                                    fixtureTrack.albumName,

                                "secondary-types": [],
                            },
                        ],
                    })
                )

                .mockResolvedValueOnce(
                    mockResponse({
                        genres: [
                            {
                                name: "Metal",

                                count: 8,
                            },
                        ],
                    })
                );

            const service =
                createTestService(fetchMock);

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres).toEqual([
                "metal",
            ]);

            const releaseGroupRequest =
                new URL(
                    fetchMock.mock.calls[4][0]
                );

            expect(
                releaseGroupRequest.pathname
            ).toBe(
                `/ws/2/release-group/` +
                RELEASE_GROUP_MBID
            );
        }
    );


    test(
        "does not reuse recording-specific genres for another track",

        async () => {

            const fetchMock = jest.fn()

                // First track.
                .mockResolvedValueOnce(
                    mockResponse(null, 404)
                )

                .mockResolvedValueOnce(
                    emptySearchResponse()
                )

                .mockResolvedValueOnce(
                    recordingRelationshipResponse()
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
                )

                // Second track, same artist.
                .mockResolvedValueOnce(
                    mockResponse(null, 404)
                )

                .mockResolvedValueOnce(
                    emptySearchResponse()
                )

                .mockResolvedValueOnce(
                    mockResponse(null, 404)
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

                    spotifyId: "C".repeat(22),

                    title:
                        "Second Fixture Track",
                });

            expect(firstResult.genres).toEqual([
                "electronic",
            ]);

            expect(secondResult.genres).toEqual([]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(7);
        }
    );


    test(
        "leaves genres empty when all matching methods fail",

        async () => {

            const fetchMock = jest.fn()

                .mockResolvedValueOnce(
                    mockResponse(null, 404)
                )

                .mockResolvedValueOnce(
                    emptySearchResponse()
                )

                .mockResolvedValueOnce(
                    mockResponse(null, 404)
                );

            const service =
                createTestService(fetchMock);

            const result =
                await service.enrichTrack(
                    fixtureTrack
                );

            expect(result.genres).toEqual([]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(3);
        }
    );


    test(
        "preserves existing populated genres without external requests",

        async () => {

            const fetchMock = jest.fn();

            const service =
                createTestService(fetchMock);

            const result =
                await service.enrichTrack({
                    ...fixtureTrack,

                    genres: ["rock"],
                });

            expect(result.genres).toEqual([
                "rock",
            ]);

            expect(fetchMock)
                .not
                .toHaveBeenCalled();
        }
    );
});