const MUSICBRAINZ_BASE_URL =
    "https://musicbrainz.org/ws/2";

const REQUEST_INTERVAL_MS = 1100;
const REQUEST_TIMEOUT_MS = 4000;

const SUCCESS_CACHE_MS = 24 * 60 * 60 * 1000;
const EMPTY_CACHE_MS = 5 * 60 * 1000;

const MAX_CACHE_ENTRIES = 500;
const MAX_GENRES = 5;
const SEARCH_LIMIT = 25;

const SPOTIFY_ID_PATTERN = /^[A-Za-z0-9]{22}$/;

const MBID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


// --------------------------------------------------
// Normalization
// --------------------------------------------------

function normalizeGenres(genres) {
    if (!Array.isArray(genres)) {
        return [];
    }

    return [
        ...new Set(
            genres
                .filter(value => typeof value === "string")
                .map(value => value.trim().toLowerCase())
                .filter(Boolean)
        ),
    ];
}


function readStoredGenres(value) {
    if (typeof value === "string") {
        try {
            return normalizeGenres(JSON.parse(value));
        } catch {
            return [];
        }
    }

    return normalizeGenres(value);
}


function normalizeName(value) {
    if (typeof value !== "string") {
        return "";
    }

    return value
        .normalize("NFKC")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();
}


function escapeSearchValue(value) {
    return value.replace(
        /[+\-!(){}\[\]^"~*?:\\/&|]/g,
        "\\$&"
    );
}


function isSpotifyId(value) {
    return typeof value === "string" &&
        SPOTIFY_ID_PATTERN.test(value);
}


function isMusicBrainzId(value) {
    return typeof value === "string" &&
        MBID_PATTERN.test(value);
}


function extractGenres(entity) {
    if (!entity || !Array.isArray(entity.genres)) {
        return [];
    }

    const rankedGenres = entity.genres
        .filter(
            genre =>
                genre &&
                typeof genre.name === "string" &&
                (
                    typeof genre.count !== "number" ||
                    genre.count > 0
                )
        )
        .sort(
            (a, b) =>
                (b.count || 0) - (a.count || 0)
        )
        .map(genre => genre.name);

    return normalizeGenres(rankedGenres)
        .slice(0, MAX_GENRES);
}


// --------------------------------------------------
// Configuration
// --------------------------------------------------

function getConfiguredUserAgent() {
    // Existing automated tests should not make
    // unexpected external API requests.
    if (process.env.NODE_ENV === "test") {
        return "";
    }

    return (
        process.env.MUSICBRAINZ_USER_AGENT || ""
    ).trim();
}


function isGenreEnrichmentEnabled() {
    return Boolean(getConfiguredUserAgent());
}


function sleep(milliseconds) {
    return new Promise(resolve => {
        setTimeout(resolve, milliseconds);
    });
}


function debug(message, details) {
    if (
        process.env.GENRE_ENRICHMENT_DEBUG !== "true"
    ) {
        return;
    }

    if (details === undefined) {
        console.log(
            `[Genre Enrichment] ${message}`
        );

        return;
    }

    console.log(
        `[Genre Enrichment] ${message}`,
        details
    );
}


// --------------------------------------------------
// Service factory
// --------------------------------------------------

function createGenreEnrichmentService({
    fetchImpl = (...args) => fetch(...args),

    userAgent,

    intervalMs = REQUEST_INTERVAL_MS,

    timeoutMs = REQUEST_TIMEOUT_MS,

    wait = sleep,
} = {}) {

    const cache = new Map();
    const pendingLookups = new Map();

    let requestQueue = Promise.resolve();

    let nextRequestAt = 0;
    let blockedUntil = 0;


    function getUserAgent() {
        return userAgent === undefined
            ? getConfiguredUserAgent()
            : userAgent;
    }


    // ----------------------------------------------
    // Cache management
    // ----------------------------------------------

    function getCachedGenres(key) {
        const entry = cache.get(key);

        if (!entry) {
            return null;
        }

        if (Date.now() >= entry.expiresAt) {
            cache.delete(key);

            return null;
        }

        return [...entry.genres];
    }


    function cacheGenres(key, genres) {
        if (
            !cache.has(key) &&
            cache.size >= MAX_CACHE_ENTRIES
        ) {
            const oldestKey =
                cache.keys().next().value;

            cache.delete(oldestKey);
        }

        cache.set(key, {
            genres: [...genres],

            expiresAt:
                Date.now() +
                (
                    genres.length > 0
                        ? SUCCESS_CACHE_MS
                        : EMPTY_CACHE_MS
                ),
        });
    }


    // ----------------------------------------------
    // HTTP requests and rate limiting
    // ----------------------------------------------

    function requestMusicBrainz(
        resource,
        parameters = {}
    ) {
        const job = requestQueue.then(async () => {

            const configuredUserAgent =
                getUserAgent();

            if (!configuredUserAgent) {
                return null;
            }

            if (Date.now() < blockedUntil) {
                throw new Error(
                    "MusicBrainz rate-limit cooldown active."
                );
            }

            const delay = Math.max(
                0,
                nextRequestAt - Date.now()
            );

            if (delay > 0) {
                await wait(delay);
            }

            const params = new URLSearchParams({
                ...parameters,
                fmt: "json",
            });

            const url =
                `${MUSICBRAINZ_BASE_URL}/${resource}` +
                `?${params.toString()}`;

            nextRequestAt =
                Date.now() + intervalMs;

            const controller =
                new AbortController();

            const timeout = setTimeout(
                () => controller.abort(),
                timeoutMs
            );

            debug("Request", {
                resource,
                parameters,
            });

            try {
                const response =
                    await fetchImpl(url, {
                        method: "GET",

                        headers: {
                            Accept:
                                "application/json",

                            "User-Agent":
                                configuredUserAgent,
                        },

                        signal:
                            controller.signal,
                    });

                debug("HTTP response", {
                    resource,
                    status: response.status,
                });

                if (!response.ok) {

                    if (
                        response.status === 429 ||
                        response.status === 503
                    ) {
                        const retryAfter =
                            response.headers?.get(
                                "Retry-After"
                            );

                        const retrySeconds =
                            Number(retryAfter);

                        const retryDate =
                            Date.parse(
                                retryAfter || ""
                            );

                        let retryDelay = 60000;

                        if (
                            retryAfter &&
                            Number.isFinite(
                                retrySeconds
                            )
                        ) {
                            retryDelay = Math.max(
                                retryDelay,
                                retrySeconds * 1000
                            );

                        } else if (
                            Number.isFinite(retryDate)
                        ) {
                            retryDelay = Math.max(
                                retryDelay,
                                retryDate - Date.now()
                            );
                        }

                        blockedUntil =
                            Date.now() + retryDelay;

                        debug("Rate-limit cooldown", {
                            retryDelay,
                        });
                    }

                    if (
                        response.body &&
                        typeof response.body.cancel
                            === "function"
                    ) {
                        await response.body
                            .cancel()
                            .catch(() => {});
                    }

                    if (response.status === 404) {
                        return null;
                    }

                    throw new Error(
                        `MusicBrainz request failed ` +
                        `(${response.status}).`
                    );
                }

                const data = await response.json();

                if (
                    !data ||
                    typeof data !== "object" ||
                    Array.isArray(data)
                ) {
                    throw new Error(
                        "Invalid MusicBrainz response."
                    );
                }

                return data;

            } finally {
                clearTimeout(timeout);
            }
        });

        // A failed request must not permanently
        // break the request queue.
        requestQueue = job.catch(() => {});

        return job;
    }


    // ----------------------------------------------
    // Artist and recording URL relationships
    // ----------------------------------------------

    async function findLinkedEntityIds(
        spotifyType,
        spotifyId,
        entityType
    ) {
        if (!isSpotifyId(spotifyId)) {
            return [];
        }

        const spotifyUrl =
            `https://open.spotify.com/` +
            `${spotifyType}/${spotifyId}`;

        const data = await requestMusicBrainz(
            "url",
            {
                resource: spotifyUrl,
                inc: `${entityType}-rels`,
            }
        );

        if (
            !data ||
            !Array.isArray(data.relations)
        ) {
            return [];
        }

        return [
            ...new Set(
                data.relations
                    .map(
                        relation =>
                            relation[entityType]?.id
                    )
                    .filter(isMusicBrainzId)
            ),
        ];
    }


    async function findLinkedArtistIds(
        spotifyArtistId
    ) {
        return findLinkedEntityIds(
            "artist",
            spotifyArtistId,
            "artist"
        );
    }


    async function findLinkedRecordingIds(
        spotifyTrackId
    ) {
        return findLinkedEntityIds(
            "track",
            spotifyTrackId,
            "recording"
        );
    }


    // ----------------------------------------------
    // Artist-credit verification
    // ----------------------------------------------

    function findMatchingArtistIds(
        credits,
        expectedArtistName,
        knownArtistId = null
    ) {
        if (!Array.isArray(credits)) {
            return [];
        }

        const expectedName =
            normalizeName(expectedArtistName);

        const ids = new Set();

        for (const credit of credits) {

            const artistId =
                credit.artist?.id;

            if (!isMusicBrainzId(artistId)) {
                continue;
            }

            if (knownArtistId) {
                if (artistId === knownArtistId) {
                    ids.add(artistId);
                }

                continue;
            }

            const names = [
                normalizeName(credit.name),

                normalizeName(
                    credit.artist?.name
                ),
            ];

            if (
                expectedName &&
                names.includes(expectedName)
            ) {
                ids.add(artistId);
            }
        }

        return [...ids];
    }


    // ----------------------------------------------
    // Expanded recording search
    // ----------------------------------------------

    async function findRecordingMatch(
        track,
        knownArtistId = null
    ) {
        const title =
            escapeSearchValue(track.title);

        const artist =
            escapeSearchValue(track.artistName);

        const artistQuery = knownArtistId

            ? `arid:${knownArtistId}`

            : (
                `(artist:"${artist}" ` +
                `OR artistname:"${artist}" ` +
                `OR creditname:"${artist}")`
            );

        const query =
            `recording:"${title}" AND ${artistQuery}`;

        const data = await requestMusicBrainz(
            "recording",
            {
                query,

                limit: String(SEARCH_LIMIT),
            }
        );

        const emptyResult = {
            artistId: null,
            recordingId: null,
            ambiguous: false,
        };

        if (
            !data ||
            !Array.isArray(data.recordings)
        ) {
            return emptyResult;
        }

        debug("Recording search results", {
            totalMatches: data.count,

            returnedMatches:
                data.recordings.length,
        });

        // Avoid choosing an identity from a
        // truncated search result set.
        if (
            !Number.isInteger(data.count) ||
            data.count > SEARCH_LIMIT
        ) {
            return emptyResult;
        }

        const expectedTitle =
            normalizeName(track.title);

        const artistIds = new Set();
        const recordingIds = new Set();

        let matchedRecordings = 0;

        for (const recording of data.recordings) {

            if (
                normalizeName(recording.title) !==
                expectedTitle
            ) {
                continue;
            }

            const score =
                Number(recording.score);

            if (
                !Number.isFinite(score) ||
                score < 90
            ) {
                continue;
            }

            const matchingArtists =
                findMatchingArtistIds(
                    recording["artist-credit"],

                    track.artistName,

                    knownArtistId
                );

            if (matchingArtists.length === 0) {
                continue;
            }

            matchedRecordings++;

            for (const id of matchingArtists) {
                artistIds.add(id);
            }

            if (
                isMusicBrainzId(recording.id)
            ) {
                recordingIds.add(recording.id);
            }
        }

        if (artistIds.size > 1) {

            debug(
                "Rejected ambiguous artist matches"
            );

            return {
                ...emptyResult,

                ambiguous: true,
            };
        }

        if (artistIds.size !== 1) {
            return emptyResult;
        }

        return {
            artistId:
                [...artistIds][0],

            recordingId:
                matchedRecordings === 1 &&
                recordingIds.size === 1

                    ? [...recordingIds][0]

                    : null,

            ambiguous: false,
        };
    }


    // ----------------------------------------------
    // Entity genre lookups
    // ----------------------------------------------

    async function fetchArtistGenres(artistId) {
        if (!isMusicBrainzId(artistId)) {
            return [];
        }

        const artist = await requestMusicBrainz(
            `artist/${artistId}`,
            {
                inc: "genres",
            }
        );

        const genres =
            extractGenres(artist);

        debug("Artist genres", {
            artistId,
            genres,
        });

        return genres;
    }


    async function fetchRecording(recordingId) {
        if (!isMusicBrainzId(recordingId)) {
            return null;
        }

        return requestMusicBrainz(
            `recording/${recordingId}`,
            {
                inc:
                    "genres+artist-credits+release-groups",
            }
        );
    }


    function findSuitableReleaseGroup(
        recording,
        albumName
    ) {
        const groups =
            recording?.["release-groups"];

        if (!Array.isArray(groups)) {
            return null;
        }

        // Compilation genres are generally less
        // reliable as a classification of one track.
        const eligibleGroups = groups.filter(
            group =>
                isMusicBrainzId(group.id) &&
                !(
                    group["secondary-types"] || []
                ).some(
                    type =>
                        normalizeName(type) ===
                        "compilation"
                )
        );

        const expectedAlbum =
            normalizeName(albumName);

        if (expectedAlbum) {
            const exactMatches =
                eligibleGroups.filter(
                    group =>
                        normalizeName(group.title) ===
                        expectedAlbum
                );

            if (exactMatches.length === 1) {
                return exactMatches[0].id;
            }

            // Do not use an unrelated album
            // when the expected album is known.
            return null;
        }

        const ids = [
            ...new Set(
                eligibleGroups.map(
                    group => group.id
                )
            ),
        ];

        return ids.length === 1
            ? ids[0]
            : null;
    }


    async function fetchReleaseGroupGenres(
        releaseGroupId
    ) {
        if (!isMusicBrainzId(releaseGroupId)) {
            return [];
        }

        const group = await requestMusicBrainz(
            `release-group/${releaseGroupId}`,
            {
                inc: "genres",
            }
        );

        const genres =
            extractGenres(group);

        debug("Release-group genres", {
            releaseGroupId,
            genres,
        });

        return genres;
    }


    // ----------------------------------------------
    // Recording-level fallback
    // ----------------------------------------------

    async function resolveRecordingGenres(
        recordingId,
        track,
        knownArtistId,
        attemptedArtistIds
    ) {
        const recording =
            await fetchRecording(recordingId);

        if (!recording) {
            return {
                genres: [],
                source: "unresolved",
            };
        }

        const recordingGenres =
            extractGenres(recording);

        if (recordingGenres.length > 0) {
            return {
                genres: recordingGenres,

                source: "recording",
            };
        }

        const releaseGroupId =
            findSuitableReleaseGroup(
                recording,
                track.albumName
            );

        if (releaseGroupId) {
            const groupGenres =
                await fetchReleaseGroupGenres(
                    releaseGroupId
                );

            if (groupGenres.length > 0) {
                return {
                    genres: groupGenres,

                    source: "release-group",
                };
            }
        }

        const matchingArtists =
            findMatchingArtistIds(
                recording["artist-credit"],

                track.artistName,

                knownArtistId
            );

        if (matchingArtists.length === 1) {
            const artistId =
                matchingArtists[0];

            if (
                !attemptedArtistIds.has(artistId)
            ) {
                attemptedArtistIds.add(artistId);

                const genres =
                    await fetchArtistGenres(
                        artistId
                    );

                if (genres.length > 0) {
                    return {
                        genres,

                        source: "artist",
                    };
                }
            }
        }

        return {
            genres: [],
            source: "unresolved",
        };
    }


    // ----------------------------------------------
    // Main matching and enrichment pipeline
    // ----------------------------------------------

    async function resolveTrackGenres(track) {
        const attemptedArtistIds = new Set();

        let knownArtistId = null;

        // 1. Attempt a verified Spotify artist
        // relationship.
        const linkedArtistIds =
            await findLinkedArtistIds(
                track.artistId
            );

        if (linkedArtistIds.length > 1) {
            debug(
                "Rejected ambiguous Spotify artist link"
            );

            return {
                genres: [],
                source: "ambiguous",
            };
        }

        if (linkedArtistIds.length === 1) {

            knownArtistId =
                linkedArtistIds[0];

            attemptedArtistIds.add(
                knownArtistId
            );

            const genres =
                await fetchArtistGenres(
                    knownArtistId
                );

            if (genres.length > 0) {
                return {
                    genres,

                    source: "artist",
                };
            }
        }

        // 2. Search for the recording using
        // multiple artist-credit search fields.
        const match =
            await findRecordingMatch(
                track,
                knownArtistId
            );

        if (match.ambiguous) {
            return {
                genres: [],
                source: "ambiguous",
            };
        }

        if (
            match.artistId &&
            !attemptedArtistIds.has(
                match.artistId
            )
        ) {
            attemptedArtistIds.add(
                match.artistId
            );

            const genres =
                await fetchArtistGenres(
                    match.artistId
                );

            if (genres.length > 0) {
                return {
                    genres,

                    source: "artist",
                };
            }
        }

        // 3. Try a uniquely identified recording.
        let recordingId =
            match.recordingId;

        // If text matching did not identify one
        // recording, try its Spotify track URL.
        if (!recordingId) {

            const linkedRecordingIds =
                await findLinkedRecordingIds(
                    track.spotifyId
                );

            if (
                linkedRecordingIds.length === 1
            ) {
                recordingId =
                    linkedRecordingIds[0];

            } else if (
                linkedRecordingIds.length > 1
            ) {
                debug(
                    "Rejected ambiguous Spotify recording link"
                );

                return {
                    genres: [],
                    source: "ambiguous",
                };
            }
        }

        // 4. Try recording and release-group
        // genres when artist genres are missing.
        if (recordingId) {
            return resolveRecordingGenres(
                recordingId,

                track,

                knownArtistId ||
                    match.artistId,

                attemptedArtistIds
            );
        }

        // 5. Leave unavailable genres empty.
        return {
            genres: [],
            source: "unresolved",
        };
    }


    // ----------------------------------------------
    // Public genre lookup
    // ----------------------------------------------

    async function getGenresForTrack(track) {
        if (
            !getUserAgent() ||
            !track ||
            !isSpotifyId(track.artistId) ||
            !normalizeName(track.artistName) ||
            !normalizeName(track.title)
        ) {
            return [];
        }

        const artistKey =
            `artist:${track.artistId}`;

        const trackKey =
            isSpotifyId(track.spotifyId)

                ? `track:${track.spotifyId}`

                : (
                    `track:${track.artistId}:` +
                    normalizeName(track.title)
                );

        // More specific cached recording results
        // take precedence over artist classifications.
        const cachedTrackGenres =
            getCachedGenres(trackKey);

        if (cachedTrackGenres !== null) {

            debug("Track cache hit", {
                spotifyId: track.spotifyId,
            });

            return cachedTrackGenres;
        }

        const cachedArtistGenres =
            getCachedGenres(artistKey);

        if (cachedArtistGenres !== null) {

            debug("Artist cache hit", {
                artistId: track.artistId,
            });

            return cachedArtistGenres;
        }

        if (pendingLookups.has(trackKey)) {
            const genres =
                await pendingLookups.get(
                    trackKey
                );

            return [...genres];
        }

        const lookup = (async () => {
            try {
                const result =
                    await resolveTrackGenres(
                        track
                    );

                const genres =
                    normalizeGenres(
                        result.genres
                    );

                // Only artist-level classifications
                // can be reused for another track.
                if (
                    result.source === "artist" &&
                    genres.length > 0
                ) {
                    cacheGenres(
                        artistKey,
                        genres
                    );
                }

                cacheGenres(
                    trackKey,
                    genres
                );

                debug("Lookup completed", {
                    spotifyId: track.spotifyId,

                    artistId: track.artistId,

                    source: result.source,

                    genresFound: genres.length,

                    genres,
                });

                return genres;

            } catch (error) {

                debug("Lookup failed", {
                    spotifyId: track.spotifyId,

                    artistId: track.artistId,

                    message: error.message,

                    cause:
                        error.cause?.code ||
                        null,
                });

                // External failures must not
                // prevent valid song persistence.
                cacheGenres(trackKey, []);

                return [];
            }
        })();

        pendingLookups.set(
            trackKey,
            lookup
        );

        try {
            const genres = await lookup;

            return [...genres];

        } finally {
            pendingLookups.delete(trackKey);
        }
    }


    async function enrichTrack(track) {
        if (!track) {
            return track;
        }

        const existingGenres =
            normalizeGenres(track.genres);

        if (existingGenres.length > 0) {
            return {
                ...track,

                genres: existingGenres,
            };
        }

        const genres =
            await getGenresForTrack(track);

        return {
            ...track,

            genres,
        };
    }


    return {
        getGenresForTrack,

        enrichTrack,
    };
}


// --------------------------------------------------
// Default service instance and exports
// --------------------------------------------------

const defaultService =
    createGenreEnrichmentService();


module.exports = {
    normalizeGenres,

    readStoredGenres,

    isGenreEnrichmentEnabled,

    createGenreEnrichmentService,

    getGenresForTrack:
        defaultService.getGenresForTrack,

    enrichTrack:
        defaultService.enrichTrack,
};