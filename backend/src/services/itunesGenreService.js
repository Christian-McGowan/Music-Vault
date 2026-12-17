const ITUNES_ENDPOINT =
    "https://itunes.apple.com/search";

const REQUEST_INTERVAL_MS = 4000;
const REQUEST_TIMEOUT_MS = 10000;

const SUCCESS_CACHE_MS = 24 * 60 * 60 * 1000;
const EMPTY_CACHE_MS = 5 * 60 * 1000;

const MIN_COOLDOWN_MS = 60000;
const MAX_CACHE_ENTRIES = 500;


// --------------------------------------------------
// Configuration
// --------------------------------------------------

function isITunesEnabled() {
    return (
        process.env.NODE_ENV !== "test" &&
        process.env.ITUNES_GENRE_ENABLED === "true"
    );
}


// --------------------------------------------------
// Utilities
// --------------------------------------------------

function normalizeText(value) {
    if (typeof value !== "string") {
        return "";
    }

    return value
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[’‘]/g, "'")
        .replace(/\s+/g, " ")
        .trim();
}


function normalizeGenre(value) {
    const genre = normalizeText(value);

    if (!genre || genre === "music") {
        return null;
    }

    return genre;
}


function sleep(milliseconds) {
    return new Promise(resolve => {
        setTimeout(resolve, milliseconds);
    });
}


function debug(message, details = {}) {
    if (
        process.env.GENRE_ENRICHMENT_DEBUG === "true"
    ) {
        console.log(
            `[iTunes Genre Enrichment] ${message}`,
            details
        );
    }
}


function getCooldownMilliseconds(retryAfter) {
    if (retryAfter) {
        const seconds = Number(retryAfter);

        if (
            Number.isFinite(seconds) &&
            seconds >= 0
        ) {
            return Math.max(
                MIN_COOLDOWN_MS,
                seconds * 1000
            );
        }

        const retryDate = Date.parse(retryAfter);

        if (Number.isFinite(retryDate)) {
            return Math.max(
                MIN_COOLDOWN_MS,
                retryDate - Date.now()
            );
        }
    }

    return MIN_COOLDOWN_MS;
}


// --------------------------------------------------
// Recording identity matching
// --------------------------------------------------

function findMatchingRecording(track, results) {
    if (
        !track ||
        !Array.isArray(results)
    ) {
        return null;
    }

    const expectedTitle =
        normalizeText(track.title);

    const expectedArtist =
        normalizeText(track.artistName);

    const expectedAlbum =
        normalizeText(track.albumName);

    const expectedDuration =
        Number(track.durationMs);

    if (
        !expectedTitle ||
        !expectedArtist ||
        !Number.isFinite(expectedDuration) ||
        expectedDuration <= 0
    ) {
        return null;
    }

    const matches = [];

    for (const result of results) {
        if (
            result.wrapperType !== "track" ||
            result.kind !== "song"
        ) {
            continue;
        }

        const title =
            normalizeText(result.trackName);

        const artist =
            normalizeText(result.artistName);

        const album =
            normalizeText(result.collectionName);

        const duration =
            Number(result.trackTimeMillis);

        const genre =
            normalizeGenre(
                result.primaryGenreName
            );

        if (
            title !== expectedTitle ||
            artist !== expectedArtist ||
            !genre ||
            !Number.isFinite(duration)
        ) {
            continue;
        }

        const durationDifference =
            Math.abs(
                expectedDuration - duration
            );

        // Reject recordings with substantially
        // different durations.

        if (durationDifference > 3000) {
            continue;
        }

        const albumMatches =
            Boolean(expectedAlbum) &&
            album === expectedAlbum;

        matches.push({
            trackId: result.trackId,

            genre,

            albumMatches,

            durationDifference,

            score:
                100 +
                (albumMatches ? 20 : 0) -
                durationDifference / 1000,
        });
    }

    if (matches.length === 0) {
        return null;
    }

    matches.sort(
        (first, second) =>
            second.score - first.score
    );

    const best = matches[0];

    // Reject conflicting classifications among
    // similarly strong recording matches.

    const conflictingMatch =
        matches.slice(1).some(candidate =>
            candidate.genre !== best.genre &&
            best.score - candidate.score <= 5
        );

    if (conflictingMatch) {
        return null;
    }

    return best;
}


// --------------------------------------------------
// Provider factory
// --------------------------------------------------

function createITunesGenreService({
    fetchImpl = (...args) => fetch(...args),

    intervalMs = REQUEST_INTERVAL_MS,

    timeoutMs = REQUEST_TIMEOUT_MS,

    country = "US",

    wait = sleep,
} = {}) {

    const cache = new Map();
    const pendingLookups = new Map();

    let requestQueue = Promise.resolve();

    let nextRequestAt = 0;
    let blockedUntil = 0;


    function unresolved(status = "no-match") {
        return {
            source: "itunes",

            scope: null,

            status,

            genres: [],
        };
    }


    function getCacheKey(track) {
        return JSON.stringify([
            normalizeText(track.title),
            normalizeText(track.artistName),
            normalizeText(track.albumName),
            Number(track.durationMs),
            country,
        ]);
    }


    function readCache(key) {
        const entry = cache.get(key);

        if (!entry) {
            return null;
        }

        if (Date.now() >= entry.expiresAt) {
            cache.delete(key);

            return null;
        }

        return {
            ...entry.result,

            genres: [...entry.result.genres],
        };
    }


    function writeCache(key, result) {
        if (
            !cache.has(key) &&
            cache.size >= MAX_CACHE_ENTRIES
        ) {
            cache.delete(
                cache.keys().next().value
            );
        }

        cache.set(key, {
            result: {
                ...result,

                genres: [...result.genres],
            },

            expiresAt:
                Date.now() +
                (
                    result.genres.length > 0
                        ? SUCCESS_CACHE_MS
                        : EMPTY_CACHE_MS
                ),
        });
    }


    // ----------------------------------------------
    // External request
    // ----------------------------------------------

    function searchRecording(track) {
        const job = requestQueue.then(async () => {

            if (Date.now() < blockedUntil) {
                return unresolved("deferred");
            }

            const delay = Math.max(
                0,
                nextRequestAt - Date.now()
            );

            if (delay > 0) {
                await wait(delay);
            }

            const url =
                new URL(ITUNES_ENDPOINT);

            url.searchParams.set(
                "term",

                `${track.artistName} ${track.title}`
            );

            url.searchParams.set(
                "country",
                country
            );

            url.searchParams.set(
                "media",
                "music"
            );

            url.searchParams.set(
                "entity",
                "song"
            );

            url.searchParams.set(
                "limit",
                "25"
            );

            const controller =
                new AbortController();

            const timeout = setTimeout(
                () => controller.abort(),
                timeoutMs
            );

            nextRequestAt =
                Date.now() + intervalMs;

            try {
                debug("Request started");

                const response =
                    await fetchImpl(
                        url.toString(),

                        {
                            headers: {
                                Accept:
                                    "application/json",
                            },

                            signal:
                                controller.signal,
                        }
                    );

                debug("HTTP response", {
                    status: response.status,
                });

                if (!response.ok) {
                    if (
                        response.status === 429 ||
                        response.status === 503
                    ) {
                        blockedUntil =
                            Date.now() +
                            getCooldownMilliseconds(
                                response.headers?.get?.(
                                    "Retry-After"
                                )
                            );
                    }

                    try {
                        await response.body?.cancel?.();
                    } catch {
                        // Ignore cleanup failures.
                    }

                    return unresolved("deferred");
                }

                const data =
                    await response.json();

                if (!Array.isArray(data.results)) {
                    return unresolved("deferred");
                }

                const match =
                    findMatchingRecording(
                        track,
                        data.results
                    );

                if (!match) {
                    return unresolved();
                }

                const result = {
                    source: "itunes",

                    scope: "track",

                    status: "resolved",

                    genres: [
                        match.genre,
                    ],

                    evidence: {
                        matchMethod:
                            "title-artist-duration",

                        albumMatches:
                            match.albumMatches,

                        durationDifference:
                            match.durationDifference,
                    },
                };

                debug("Genre resolved", result);

                return result;

            } catch (error) {
                debug("Lookup failed", {
                    message: error.message,
                });

                return unresolved("deferred");

            } finally {
                clearTimeout(timeout);
            }
        });

        requestQueue =
            job.catch(() => {});

        return job;
    }


    // ----------------------------------------------
    // Public provider interface
    // ----------------------------------------------

    async function getGenreEvidence(track) {
        if (
            !track ||
            !normalizeText(track.title) ||
            !normalizeText(track.artistName) ||
            !Number.isFinite(
                Number(track.durationMs)
            ) ||
            Number(track.durationMs) <= 0
        ) {
            return unresolved();
        }

        const key = getCacheKey(track);

        const cached = readCache(key);

        if (cached !== null) {
            debug("Cache hit");

            return cached;
        }

        if (pendingLookups.has(key)) {
            return pendingLookups.get(key);
        }

        const pending =
            searchRecording(track)
                .then(result => {
                    // Temporary failures must not
                    // become cached missing metadata.

                    if (
                        result.status !== "deferred"
                    ) {
                        writeCache(key, result);
                    }

                    return result;
                });

        pendingLookups.set(
            key,
            pending
        );

        try {
            return await pending;

        } finally {
            pendingLookups.delete(key);
        }
    }


    async function getGenresForTrack(track) {
        const result =
            await getGenreEvidence(track);

        return result.genres;
    }


    async function enrichTrack(track) {
        if (!track) {
            return track;
        }

        if (
            Array.isArray(track.genres) &&
            track.genres.length > 0
        ) {
            return track;
        }

        return {
            ...track,

            genres:
                await getGenresForTrack(track),
        };
    }


    return {
        getGenreEvidence,
        getGenresForTrack,
        enrichTrack,
    };
}


// --------------------------------------------------
// Exports
// --------------------------------------------------

module.exports = {
    isITunesEnabled,

    findMatchingRecording,

    createITunesGenreService,
};