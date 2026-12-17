const WIKIDATA_ENDPOINT =
    "https://query-next.wikidata.org/sparql";

const REQUEST_INTERVAL_MS = 3000;
const REQUEST_TIMEOUT_MS = 5000;

const SUCCESS_CACHE_MS = 24 * 60 * 60 * 1000;
const EMPTY_CACHE_MS = 5 * 60 * 1000;

const MIN_COOLDOWN_MS = 60000;

const MAX_CACHE_ENTRIES = 500;
const MAX_GENRES = 5;
const MAX_QUERY_ROWS = 100;

const SPOTIFY_ID_PATTERN =
    /^[A-Za-z0-9]{22}$/;

const PROPERTIES = {
    track: "P2207",
    album: "P2205",
    artist: "P1902",
};

const PREFERRED_RANK =
    "http://wikiba.se/ontology#PreferredRank";

const DEPRECATED_RANK =
    "http://wikiba.se/ontology#DeprecatedRank";


// --------------------------------------------------
// Configuration
// --------------------------------------------------

function getConfiguredUserAgent() {
    return (
        process.env.WIKIDATA_USER_AGENT ||
        process.env.MUSICBRAINZ_USER_AGENT ||
        ""
    ).trim();
}

function isWikidataEnabled() {
    return (
        process.env.NODE_ENV !== "test" &&
        process.env.WIKIDATA_GENRE_FALLBACK === "true" &&
        Boolean(getConfiguredUserAgent())
    );
}

function isTrackFirstEnabled() {
    return (
        process.env.NODE_ENV !== "test" &&
        process.env.WIKIDATA_TRACK_FIRST === "true"
    );
}


// --------------------------------------------------
// Utilities
// --------------------------------------------------

function normalizeGenres(genres) {
    if (!Array.isArray(genres)) {
        return [];
    }

    return [
        ...new Set(
            genres
                .filter(value =>
                    typeof value === "string"
                )
                .map(value =>
                    value.trim().toLowerCase()
                )
                .filter(Boolean)
        ),
    ];
}

function isValidSpotifyId(value) {
    return (
        typeof value === "string" &&
        SPOTIFY_ID_PATTERN.test(value)
    );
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
            `[Wikidata Genre Enrichment] ${message}`,
            details
        );
    }
}

function getCooldownMilliseconds(retryAfter) {
    if (
        typeof retryAfter !== "string" ||
        !retryAfter.trim()
    ) {
        return MIN_COOLDOWN_MS;
    }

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

    return MIN_COOLDOWN_MS;
}


// --------------------------------------------------
// SPARQL query construction
// --------------------------------------------------

function buildGenreQuery(identifier, scope) {
    if (!isValidSpotifyId(identifier)) {
        throw new Error(
            "Invalid Spotify artist identifier."
        );
    }

    if (!Object.hasOwn(PROPERTIES, scope)) {
        throw new Error(
            "Invalid metadata lookup scope."
        );
    }

    const property = PROPERTIES[scope];

    // Keep the artist binding name for compatibility
    // with existing response fixtures and tests.
    // It represents the matched entity at any scope.

    return `
        PREFIX wdt:
            <http://www.wikidata.org/prop/direct/>

        PREFIX p:
            <http://www.wikidata.org/prop/>

        PREFIX ps:
            <http://www.wikidata.org/prop/statement/>

        PREFIX wikibase:
            <http://wikiba.se/ontology#>

        PREFIX prov:
            <http://www.w3.org/ns/prov#>

        PREFIX rdfs:
            <http://www.w3.org/2000/01/rdf-schema#>

        SELECT DISTINCT
            ?artist
            ?genreLabel
            ?rank
            ?referenced

        WHERE {
            ?artist wdt:${property} "${identifier}" .

            OPTIONAL {
                ?artist p:P136 ?statement .

                ?statement ps:P136 ?genre .

                ?statement wikibase:rank ?rank .

                FILTER(
                    ?rank != wikibase:DeprecatedRank
                )

                ?genre rdfs:label ?genreLabel .

                FILTER(
                    LANG(?genreLabel) = "en"
                )

                BIND(
                    EXISTS {
                        ?statement prov:wasDerivedFrom ?reference .
                    }
                    AS ?referenced
                )
            }
        }

        ORDER BY ?artist ?genreLabel

        LIMIT ${MAX_QUERY_ROWS + 1}
    `;
}

function buildArtistGenreQuery(artistId) {
    return buildGenreQuery(
        artistId,
        "artist"
    );
}


// --------------------------------------------------
// Genre evidence ranking
// --------------------------------------------------

function extractGenreEvidence(data) {
    const bindings =
        data?.results?.bindings;

    if (!Array.isArray(bindings)) {
        throw new Error(
            "Invalid Wikidata response."
        );
    }

    if (
        bindings.length === 0 ||
        bindings.length > MAX_QUERY_ROWS
    ) {
        return [];
    }

    const entityIds = new Set();

    for (const row of bindings) {
        const entityId =
            row.artist?.value;

        if (
            typeof entityId !== "string" ||
            !/^https?:\/\/www\.wikidata\.org\/entity\/Q\d+$/
                .test(entityId)
        ) {
            return [];
        }

        entityIds.add(entityId);
    }

    if (entityIds.size !== 1) {
        debug("Ambiguous entity match", {
            matchingEntities:
                entityIds.size,
        });

        return [];
    }

    const genreMap = new Map();

    for (const row of bindings) {
        const genre =
            normalizeGenres([
                row.genreLabel?.value,
            ])[0];

        if (!genre || genre === "music") {
            continue;
        }

        const rank =
            row.rank?.value;

        if (rank === DEPRECATED_RANK) {
            continue;
        }

        const preferred =
            rank === PREFERRED_RANK;

        const referenced =
            row.referenced?.value === "true" ||
            row.referenced?.value === "1";

        // Evidence-ranking heuristic.
        // This is not an accuracy probability.
        const evidenceScore =
            (preferred ? 2 : 0) +
            (referenced ? 1 : 0);

        const existing =
            genreMap.get(genre);

        if (
            !existing ||
            evidenceScore > existing.evidenceScore
        ) {
            genreMap.set(genre, {
                genre,
                preferred,
                referenced,
                evidenceScore,
            });
        }
    }

    return [...genreMap.values()]
        .sort(
            (first, second) =>
                second.evidenceScore -
                first.evidenceScore
        )
        .slice(0, MAX_GENRES);
}

function extractGenresFromResponse(data) {
    return extractGenreEvidence(data)
        .map(item => item.genre);
}


// --------------------------------------------------
// Provider factory
// --------------------------------------------------

function createWikidataGenreService({
    fetchImpl = (...args) => fetch(...args),

    userAgent,

    intervalMs = REQUEST_INTERVAL_MS,

    timeoutMs = REQUEST_TIMEOUT_MS,

    trackFirst,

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

    function shouldUseTrackFirst() {
        return trackFirst === undefined
            ? isTrackFirstEnabled()
            : Boolean(trackFirst);
    }


    // ----------------------------------------------
    // Cache management
    // ----------------------------------------------

    function readCache(key) {
        const entry = cache.get(key);

        if (!entry) {
            return null;
        }

        if (Date.now() >= entry.expiresAt) {
            cache.delete(key);

            return null;
        }

        return entry.evidence.map(
            item => ({ ...item })
        );
    }

    function writeCache(key, evidence) {
        if (
            !cache.has(key) &&
            cache.size >= MAX_CACHE_ENTRIES
        ) {
            cache.delete(
                cache.keys().next().value
            );
        }

        cache.set(key, {
            evidence:
                evidence.map(
                    item => ({ ...item })
                ),

            expiresAt:
                Date.now() +
                (
                    evidence.length > 0
                        ? SUCCESS_CACHE_MS
                        : EMPTY_CACHE_MS
                ),
        });
    }


    // ----------------------------------------------
    // External HTTP requests
    // ----------------------------------------------

    function requestGenres(identifier, scope) {
        const job = requestQueue.then(async () => {

            if (Date.now() < blockedUntil) {
                throw new Error(
                    "Wikidata cooldown active."
                );
            }

            if (!getUserAgent()) {
                return [];
            }

            const delay = Math.max(
                0,
                nextRequestAt - Date.now()
            );

            if (delay > 0) {
                await wait(delay);
            }

            const url =
                new URL(WIKIDATA_ENDPOINT);

            url.searchParams.set(
                "query",
                buildGenreQuery(
                    identifier,
                    scope
                )
            );

            url.searchParams.set(
                "format",
                "json"
            );

            const controller =
                new AbortController();

            const timeout = setTimeout(
                () => controller.abort(),
                timeoutMs
            );

            nextRequestAt =
                Date.now() + intervalMs;

            debug("Request started", {
                scope,
                identifier,
            });

            try {
                const response =
                    await fetchImpl(
                        url.toString(),
                        {
                            method: "GET",

                            headers: {
                                Accept:
                                    "application/sparql-results+json",

                                "User-Agent":
                                    getUserAgent(),
                            },

                            signal:
                                controller.signal,
                        }
                    );

                debug("HTTP response", {
                    scope,
                    identifier,
                    status: response.status,
                });

                if (!response.ok) {
                    if (
                        response.status === 429 ||
                        response.status === 503
                    ) {
                        const retryAfter =
                            response.headers?.get?.(
                                "Retry-After"
                            );

                        blockedUntil =
                            Date.now() +
                            getCooldownMilliseconds(
                                retryAfter
                            );

                        debug(
                            "Cooldown activated",
                            {
                                status:
                                    response.status,

                                retryAt:
                                    new Date(
                                        blockedUntil
                                    ).toISOString(),
                            }
                        );
                    }

                    try {
                        await response.body?.cancel?.();
                    } catch {
                        // Ignore cleanup errors.
                    }

                    throw new Error(
                        `Wikidata request failed ` +
                        `(${response.status}).`
                    );
                }

                const data =
                    await response.json();

                const evidence =
                    extractGenreEvidence(data);

                debug("Lookup completed", {
                    source: "wikidata",
                    scope,
                    identifier,

                    genresFound:
                        evidence.length,

                    genres:
                        evidence.map(
                            item => item.genre
                        ),

                    evidence,
                });

                return evidence;

            } finally {
                clearTimeout(timeout);
            }
        });

        requestQueue =
            job.catch(() => {});

        return job;
    }


    // ----------------------------------------------
    // Scoped lookup and request deduplication
    // ----------------------------------------------

    async function lookup(identifier, scope) {
        const key =
            `${scope}:${identifier}`;

        const cached =
            readCache(key);

        if (cached !== null) {
            debug("Cache hit", {
                scope,
                identifier,
            });

            return cached;
        }

        if (pendingLookups.has(key)) {
            return (
                await pendingLookups.get(key)
            ).map(item => ({ ...item }));
        }

        const pending =
            requestGenres(identifier, scope)
                .then(evidence => {
                    writeCache(key, evidence);

                    return evidence;
                });

        pendingLookups.set(
            key,
            pending
        );

        try {
            return (
                await pending
            ).map(item => ({ ...item }));

        } finally {
            pendingLookups.delete(key);
        }
    }


    // ----------------------------------------------
    // Evidence-based genre lookup
    // ----------------------------------------------

    async function getGenreEvidence(track) {
        const unresolved = {
            genres: [],
            evidence: [],
            source: "wikidata",
            scope: null,
            status: "no-match",
        };

        if (!track || !getUserAgent()) {
            return unresolved;
        }

        const lookups = [];

        if (shouldUseTrackFirst()) {
            lookups.push(
                {
                    scope: "track",

                    identifier:
                        track.spotifyId,
                },
                {
                    scope: "album",

                    identifier:
                        track.albumId,
                }
            );
        }

        lookups.push({
            scope: "artist",

            identifier:
                track.artistId,
        });

        try {
            for (const item of lookups) {
                if (
                    !isValidSpotifyId(
                        item.identifier
                    )
                ) {
                    continue;
                }

                const evidence =
                    await lookup(
                        item.identifier,
                        item.scope
                    );

                if (evidence.length > 0) {
                    return {
                        genres:
                            evidence.map(
                                entry =>
                                    entry.genre
                            ),

                        evidence,

                        source:
                            "wikidata",

                        scope:
                            item.scope,

                        status:
                            "resolved",
                    };
                }
            }

            return unresolved;

        } catch (error) {
            debug("Lookup failed", {
                spotifyId:
                    track.spotifyId,

                message:
                    error.message,
            });

            // Do not treat external failures as
            // permanently missing metadata.
            return {
                ...unresolved,

                status: "deferred",

                error:
                    error.message,
            };
        }
    }


    // ----------------------------------------------
    // Backward-compatible public interface
    // ----------------------------------------------

    async function getGenresForTrack(track) {
        const result =
            await getGenreEvidence(track);

        return result.genres;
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

                genres:
                    existingGenres,
            };
        }

        const result =
            await getGenreEvidence(track);

        return {
            ...track,

            genres:
                result.genres,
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
    isWikidataEnabled,

    buildArtistGenreQuery,

    buildGenreQuery,

    extractGenreEvidence,

    extractGenresFromResponse,

    createWikidataGenreService,
};