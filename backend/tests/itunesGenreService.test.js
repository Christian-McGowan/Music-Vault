const {
    findMatchingRecording,
    createITunesGenreService,
} = require(
    "../src/services/itunesGenreService"
);


const track = {
    title: "Fixture Song",

    artistName: "Fixture Artist",

    albumName: "Fixture Album",

    durationMs: 200000,

    genres: [],
};


function recording(overrides = {}) {
    return {
        wrapperType: "track",

        kind: "song",

        trackId: 123456,

        trackName: "Fixture Song",

        artistName: "Fixture Artist",

        collectionName: "Fixture Album",

        trackTimeMillis: 200500,

        primaryGenreName: "K-Pop",

        ...overrides,
    };
}


function mockResponse(
    results = [],
    status = 200
) {
    return {
        ok: status === 200,

        status,

        headers: {
            get: () => null,
        },

        json: async () => ({
            results,
        }),
    };
}


function createService(fetchImpl) {
    return createITunesGenreService({
        fetchImpl,

        intervalMs: 0,
    });
}


describe("iTunes genre service", () => {

    test(
        "retrieves a normalized genre from a verified recording match",

        async () => {
            const fetchMock =
                jest.fn().mockResolvedValue(
                    mockResponse([
                        recording(),
                    ])
                );

            const service =
                createService(fetchMock);

            const result =
                await service.getGenreEvidence(
                    track
                );

            expect(result.genres)
                .toEqual(["k-pop"]);

            expect(result.scope)
                .toBe("track");

            expect(result.status)
                .toBe("resolved");
        }
    );


    test(
        "rejects a recording from a different artist",

        () => {
            const match =
                findMatchingRecording(
                    track,

                    [
                        recording({
                            artistName:
                                "Different Fixture Artist",
                        }),
                    ]
                );

            expect(match).toBeNull();
        }
    );


    test(
        "rejects a recording with a different duration",

        () => {
            const match =
                findMatchingRecording(
                    track,

                    [
                        recording({
                            trackTimeMillis:
                                300000,
                        }),
                    ]
                );

            expect(match).toBeNull();
        }
    );


    test(
        "rejects a different recording title",

        () => {
            const match =
                findMatchingRecording(
                    track,

                    [
                        recording({
                            trackName:
                                "Fixture Song Remix",
                        }),
                    ]
                );

            expect(match).toBeNull();
        }
    );


    test(
        "prefers a matching album over another release",

        () => {
            const match =
                findMatchingRecording(
                    track,

                    [
                        recording({
                            trackId: 111,

                            collectionName:
                                "Different Album",

                            primaryGenreName:
                                "Pop",
                        }),

                        recording({
                            trackId: 222,
                        }),
                    ]
                );

            expect(match.trackId)
                .toBe(222);

            expect(match.genre)
                .toBe("k-pop");
        }
    );


    test(
        "rejects conflicting genres from similarly strong matches",

        () => {
            const match =
                findMatchingRecording(
                    track,

                    [
                        recording(),

                        recording({
                            trackId: 222,

                            primaryGenreName:
                                "Rock",
                        }),
                    ]
                );

            expect(match).toBeNull();
        }
    );


    test(
        "returns no genres when no recording matches",

        async () => {
            const service =
                createService(
                    jest.fn().mockResolvedValue(
                        mockResponse([])
                    )
                );

            const result =
                await service.getGenreEvidence(
                    track
                );

            expect(result.genres)
                .toEqual([]);

            expect(result.status)
                .toBe("no-match");
        }
    );


    test(
        "reuses cached recording metadata",

        async () => {
            const fetchMock =
                jest.fn().mockResolvedValue(
                    mockResponse([
                        recording(),
                    ])
                );

            const service =
                createService(fetchMock);

            await service.getGenresForTrack(track);

            await service.getGenresForTrack(track);

            expect(fetchMock)
                .toHaveBeenCalledTimes(1);
        }
    );


    test(
        "respects cooldown after HTTP 429",

        async () => {
            const fetchMock =
                jest.fn().mockResolvedValue(
                    mockResponse([], 429)
                );

            const service =
                createService(fetchMock);

            const first =
                await service.getGenreEvidence(
                    track
                );

            const second =
                await service.getGenreEvidence({
                    ...track,

                    title:
                        "Second Fixture Song",
                });

            expect(first.status)
                .toBe("deferred");

            expect(second.status)
                .toBe("deferred");

            expect(fetchMock)
                .toHaveBeenCalledTimes(1);
        }
    );


    test(
        "preserves existing genres during normal enrichment",

        async () => {
            const fetchMock = jest.fn();

            const service =
                createService(fetchMock);

            const result =
                await service.enrichTrack({
                    ...track,

                    genres: ["metal"],
                });

            expect(result.genres)
                .toEqual(["metal"]);

            expect(fetchMock)
                .not.toHaveBeenCalled();
        }
    );
});