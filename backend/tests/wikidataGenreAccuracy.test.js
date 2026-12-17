const {
    buildGenreQuery,

    extractGenreEvidence,

    createWikidataGenreService,
} = require(
    "../src/services/wikidataGenreService"
);


const TRACK_ID = "A".repeat(22);
const ALBUM_ID = "B".repeat(22);
const ARTIST_ID = "C".repeat(22);

const ENTITY =
    "http://www.wikidata.org/entity/Q999999999";

const NORMAL =
    "http://wikiba.se/ontology#NormalRank";

const PREFERRED =
    "http://wikiba.se/ontology#PreferredRank";

const DEPRECATED =
    "http://wikiba.se/ontology#DeprecatedRank";

const track = {
    spotifyId: TRACK_ID,

    albumId: ALBUM_ID,

    artistId: ARTIST_ID,

    title: "Fixture Track",

    artistName: "Fixture Artist",

    genres: [],
};


function binding(
    genre,
    {
        referenced = false,
        rank = NORMAL,
    } = {}
) {
    return {
        artist: {
            value: ENTITY,
        },

        genreLabel: {
            value: genre,
        },

        rank: {
            value: rank,
        },

        referenced: {
            value: String(referenced),
        },
    };
}


function data(bindings) {
    return {
        results: {
            bindings,
        },
    };
}


function response(
    bindings,
    status = 200
) {
    return {
        ok: status === 200,

        status,

        headers: {
            get: () => null,
        },

        json: async () =>
            data(bindings),
    };
}


function createService(fetchImpl) {
    return createWikidataGenreService({
        fetchImpl,

        userAgent:
            "MusicVaultTest/1.0 (test fixture)",

        intervalMs: 0,

        trackFirst: true,
    });
}


describe("Wikidata genre accuracy", () => {

    test(
        "constructs separate track, album and artist queries",

        () => {
            expect(
                buildGenreQuery(
                    TRACK_ID,
                    "track"
                )
            ).toContain("wdt:P2207");

            expect(
                buildGenreQuery(
                    ALBUM_ID,
                    "album"
                )
            ).toContain("wdt:P2205");

            expect(
                buildGenreQuery(
                    ARTIST_ID,
                    "artist"
                )
            ).toContain("wdt:P1902");
        }
    );


    test(
        "prioritizes referenced genres over alphabetically earlier unsupported genres",

        () => {
            const evidence =
                extractGenreEvidence(
                    data([
                        binding("j-pop"),

                        binding("k-pop", {
                            referenced: true,
                        }),

                        binding("pop music"),
                    ])
                );

            expect(
                evidence.map(
                    item => item.genre
                )
            ).toEqual([
                "k-pop",
                "j-pop",
                "pop music",
            ]);
        }
    );


    test(
        "prioritizes preferred statements",

        () => {
            const evidence =
                extractGenreEvidence(
                    data([
                        binding("pop", {
                            referenced: true,
                        }),

                        binding("hyperpop", {
                            rank: PREFERRED,
                        }),
                    ])
                );

            expect(
                evidence[0].genre
            ).toBe("hyperpop");
        }
    );


    test(
        "excludes deprecated genres and generic music labels",

        () => {
            const evidence =
                extractGenreEvidence(
                    data([
                        binding("rock"),

                        binding("metal", {
                            rank: DEPRECATED,
                        }),

                        binding("music"),
                    ])
                );

            expect(
                evidence.map(
                    item => item.genre
                )
            ).toEqual(["rock"]);
        }
    );


    test(
        "uses recording-level genres before album or artist genres",

        async () => {
            const fetchMock =
                jest.fn().mockResolvedValue(
                    response([
                        binding("k-pop"),
                    ])
                );

            const service =
                createService(fetchMock);

            const result =
                await service.getGenreEvidence(
                    track
                );

            expect(result.scope)
                .toBe("track");

            expect(result.genres)
                .toEqual(["k-pop"]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(1);
        }
    );


    test(
        "falls back to album genres when recording genres are missing",

        async () => {
            const fetchMock =
                jest.fn()
                    .mockResolvedValueOnce(
                        response([])
                    )
                    .mockResolvedValueOnce(
                        response([
                            binding("electronic"),
                        ])
                    );

            const service =
                createService(fetchMock);

            const result =
                await service.getGenreEvidence(
                    track
                );

            expect(result.scope)
                .toBe("album");

            expect(result.genres)
                .toEqual(["electronic"]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(2);
        }
    );


    test(
        "uses artist genres only after recording and album lookups fail",

        async () => {
            const fetchMock =
                jest.fn()
                    .mockResolvedValueOnce(
                        response([])
                    )
                    .mockResolvedValueOnce(
                        response([])
                    )
                    .mockResolvedValueOnce(
                        response([
                            binding("techno"),
                        ])
                    );

            const service =
                createService(fetchMock);

            const result =
                await service.getGenreEvidence(
                    track
                );

            expect(result.scope)
                .toBe("artist");

            expect(result.genres)
                .toEqual(["techno"]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(3);
        }
    );


    test(
        "does not reuse recording-specific genres for a different recording",

        async () => {
            const fetchMock =
                jest.fn()
                    .mockResolvedValueOnce(
                        response([
                            binding("rock"),
                        ])
                    )
                    .mockResolvedValueOnce(
                        response([
                            binding("electronic"),
                        ])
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

                    spotifyId:
                        "D".repeat(22),
                });

            expect(first.genres)
                .toEqual(["rock"]);

            expect(second.genres)
                .toEqual(["electronic"]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(2);
        }
    );


    test(
        "defers enrichment when an external service returns HTTP 503",

        async () => {
            const fetchMock =
                jest.fn().mockResolvedValue(
                    response([], 503)
                );

            const service =
                createService(fetchMock);

            const result =
                await service.getGenreEvidence(
                    track
                );

            expect(result.status)
                .toBe("deferred");

            expect(result.genres)
                .toEqual([]);

            expect(fetchMock)
                .toHaveBeenCalledTimes(1);
        }
    );


    test(
        "preserves existing genres during normal enrichment",

        async () => {
            const fetchMock =
                jest.fn();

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
                .not
                .toHaveBeenCalled();
        }
    );
});