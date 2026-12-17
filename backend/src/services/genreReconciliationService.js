const musicBrainz = require(
    "./musicBrainzGenreService"
);

const {
    isWikidataEnabled,
    createWikidataGenreService,
} = require("./wikidataGenreService");

const {
    isITunesEnabled,
    createITunesGenreService,
} = require("./itunesGenreService");

const {
    canonicalizeGenre,
    loadGenreVocabulary,
} = require("./genreVocabularyService");

const {
    collectProviderResults,
} = require("./genreProviderConcurrency");

const {
    normalizeGenres,
} = musicBrainz;


// --------------------------------------------------
// Configuration
// --------------------------------------------------

const SCOPE_PRIORITY = {
    track: 3,
    recording: 3,
    album: 2,
    "release-group": 2,
    artist: 1,
    unknown: 1,
};


function isReconciliationEnabled() {
    return (
        process.env.NODE_ENV !== "test" &&
        process.env.GENRE_RECONCILIATION_ENABLED === "true"
    );
}


function debug(message, details = {}) {
    if (process.env.GENRE_ENRICHMENT_DEBUG === "true") {
        console.log(
            `[Genre Reconciliation] ${message}`,
            details
        );
    }
}


// --------------------------------------------------
// Genre utility functions
// --------------------------------------------------

function uniqueGenres(values) {
    const seen = new Set();

    return normalizeGenres(values).filter(value => {
        const key =
            canonicalizeGenre(value) || value;

        if (seen.has(key)) {
            return false;
        }

        seen.add(key);

        return true;
    });
}


function sameGenres(first, second) {
    return JSON.stringify(first) ===
        JSON.stringify(second);
}


function getPriority(scope) {
    return SCOPE_PRIORITY[scope] || 0;
}


function hasStrongTrackMatch(result) {
    if (getPriority(result.scope) !== 3) {
        return false;
    }

    if (result.source === "wikidata") {
        return true;
    }

    if (result.source === "itunes") {
        return result.evidence?.albumMatches === true;
    }

    return false;
}


function hasSupportedWikidataPrimary(result, genre) {
    if (
        result.source !== "wikidata" ||
        !Array.isArray(result.evidence)
    ) {
        return false;
    }

    const selected = result.evidence.find(item =>
        canonicalizeGenre(item.genre) === genre
    );

    if (
        !selected ||
        !(selected.preferred || selected.referenced)
    ) {
        return false;
    }

    const selectedScore = Number(
        selected.evidenceScore || 0
    );

    const alternatives = result.evidence.filter(item =>
        canonicalizeGenre(item.genre) !== genre
    );

    return alternatives.every(item =>
        selectedScore > Number(item.evidenceScore || 0)
    );
}


// --------------------------------------------------
// Pure reconciliation decision
// --------------------------------------------------

function reconcileGenres(
    existingGenres,
    providerResults,
    vocabulary,
    {
        allowReplacement = false,
    } = {}
) {
    const previous = normalizeGenres(existingGenres);

    const results = providerResults.map(result => ({
        ...result,

        genres: vocabulary.validateGenres(
            result.genres
        ),
    }));

    const available = results.filter(result =>
        result.genres.length > 0 &&
        getPriority(result.scope) > 0
    );


    function finish(action, reason, genres = previous) {
        return {
            action,
            reason,
            previousGenres: previous,
            genres,
            providers: results,

            changed: !sameGenres(previous, genres),
        };
    }


    // ----------------------------------------------
    // No usable provider results
    // ----------------------------------------------

    if (available.length === 0) {
        const deferred = results.some(result =>
            result.status === "deferred" ||
            result.status === "unavailable-or-no-match"
        );

        return finish(
            deferred ? "deferred" : "preserved",

            "No usable genre evidence was available."
        );
    }


    // ----------------------------------------------
    // Identify the strongest metadata scope
    // ----------------------------------------------

    const highestPriority = Math.max(
        ...available.map(result =>
            getPriority(result.scope)
        )
    );

    const strongest = available.filter(result =>
        getPriority(result.scope) === highestPriority
    );


    // Multiple equally strong providers must share
    // at least one classification before proceeding.

    const candidates = strongest[0].genres.filter(
        genre => strongest.every(result =>
            result.genres.includes(genre)
        )
    );

    if (candidates.length === 0) {
        return finish(
            "conflict",

            "The strongest providers returned " +
            "conflicting genre classifications."
        );
    }


    function countSupport(genre) {
        return new Set(
            available
                .filter(result =>
                    result.genres.includes(genre)
                )
                .map(result => result.source)
        ).size;
    }


    // ----------------------------------------------
    // Rank supported classifications
    // ----------------------------------------------

    const ranked = [...candidates].sort(
        (first, second) =>
            countSupport(second) -
            countSupport(first)
    );

    const primary = ranked[0];

    const supportCount = countSupport(primary);

    const trackSupport = new Set(
        strongest
            .filter(result =>
                highestPriority === 3 &&
                result.genres.includes(primary)
            )
            .map(result => result.source)
    ).size;

    const strongTrackEvidence = strongest.some(
        result =>
            result.genres.includes(primary) &&
            hasStrongTrackMatch(result)
    );


    // ----------------------------------------------
    // Populate missing genres
    // ----------------------------------------------

    if (previous.length === 0) {
        return finish(
            "filled",

            "Missing genres populated from the " +
            "strongest available evidence.",

            ranked
        );
    }


    // ----------------------------------------------
    // Evaluate previously populated genres
    // ----------------------------------------------

    const primaryAlreadyStored = previous.some(
        genre =>
            canonicalizeGenre(genre) === primary
    );

    const supportedWikidata = strongest.some(
        result =>
            hasSupportedWikidataPrimary(
                result,
                primary
            )
    );


    // Recording-level evidence can justify a new
    // primary classification.

    const canUseTrackPrimary =
        highestPriority === 3 &&
        (
            strongTrackEvidence ||
            supportCount >= 2
        );


    // Weaker evidence can reorder an existing
    // classification but cannot invent a new one.

    const canReorderExisting =
        primaryAlreadyStored &&
        (
            supportCount >= 2 ||
            supportedWikidata
        );


    if (
        !canUseTrackPrimary &&
        !canReorderExisting
    ) {
        return finish(
            "preserved",

            "The new evidence is insufficient to " +
            "change populated genre metadata."
        );
    }


    // ----------------------------------------------
    // Explicit replacement mode
    // ----------------------------------------------

    // Two track-level providers must agree before
    // existing classifications can be replaced.

    if (
        allowReplacement &&
        trackSupport >= 2
    ) {
        if (sameGenres(previous, ranked)) {
            return finish(
                "preserved",

                "The existing genres already match " +
                "the recording-level consensus."
            );
        }

        return finish(
            "replaced",

            "Two recording-level providers agree; " +
            "batch replacement was explicitly enabled.",

            ranked
        );
    }


    // ----------------------------------------------
    // Conservative reconciliation mode
    // ----------------------------------------------

    const updated = uniqueGenres([
        primary,

        ...previous,

        ...(
            canUseTrackPrimary
                ? ranked
                : []
        ),
    ]);

    if (sameGenres(previous, updated)) {
        return finish(
            "preserved",

            "The existing primary genre is already " +
            "consistent with the available evidence."
        );
    }

    return finish(
        "reordered-or-extended",

        "Stronger evidence supports the new primary " +
        "genre; existing secondary genres retained.",

        updated
    );
}


// --------------------------------------------------
// Concurrent provider reconciliation service
// --------------------------------------------------

function createGenreReconciliationService({
    providers,
    vocabulary,
} = {}) {
    if (
        !Array.isArray(providers) ||
        providers.length === 0
    ) {
        throw new Error(
            "No reconciliation providers configured."
        );
    }

    if (
        !vocabulary ||
        typeof vocabulary.validateGenres !== "function"
    ) {
        throw new Error(
            "Genre vocabulary is required."
        );
    }


    // Each service instance processes one track
    // at a time.
    //
    // Providers run concurrently within that track,
    // but separate track evaluations are serialized.

    let evaluationTail = Promise.resolve();


    // ----------------------------------------------
    // Execute an individual provider
    // ----------------------------------------------

    async function queryProvider(provider, track) {
        const startedAt = Date.now();

        debug("Provider started", {
            source: provider.name,
            spotifyId: track.spotifyId,
        });

        const result = await provider.lookup({
            ...track,

            // Force a fresh evaluation instead of
            // allowing existing genres to prevent
            // the provider lookup.

            genres: [],
        });

        const genres = normalizeGenres(
            result?.genres
        );

        const output = {
            source: provider.name,

            scope: result?.scope || "unknown",

            status: result?.status ||
                (
                    genres.length > 0
                        ? "resolved"
                        : "no-match"
                ),

            genres,

            evidence: result?.evidence || null,
        };

        debug("Provider completed", {
            source: output.source,
            scope: output.scope,
            status: output.status,
            genres: output.genres,

            elapsedMs:
                Date.now() - startedAt,
        });

        return output;
    }


    // ----------------------------------------------
    // Isolate provider failures
    // ----------------------------------------------

    function handleProviderFailure(
        provider,
        error
    ) {
        debug("Provider unavailable", {
            source: provider.name,

            message:
                error instanceof Error
                    ? error.message
                    : String(error),
        });

        return {
            source: provider.name,
            scope: "unknown",
            status: "deferred",
            genres: [],
            evidence: null,
        };
    }


    // ----------------------------------------------
    // Concurrent track evaluation
    // ----------------------------------------------

    async function evaluateTrackNow(
        track,
        options
    ) {
        const startedAt = Date.now();

        debug("Concurrent evaluation started", {
            spotifyId: track.spotifyId,

            providers: providers.map(
                provider => provider.name
            ),
        });


        // Start all independent providers together.
        //
        // The concurrency utility uses
        // Promise.allSettled() to ensure that a
        // failed provider cannot discard successful
        // responses from other providers.

        const results =
            await collectProviderResults({
                providers,

                evaluateProvider: provider =>
                    queryProvider(
                        provider,
                        track
                    ),

                handleFailure:
                    handleProviderFailure,
            });


        // Preserve the existing genre reconciliation
        // algorithm and deterministic provider order.

        const decision = reconcileGenres(
            track.genres,

            results,

            vocabulary,

            options
        );

        debug("Reconciliation completed", {
            spotifyId: track.spotifyId,

            action: decision.action,

            previousGenres:
                decision.previousGenres,

            proposedGenres:
                decision.genres,

            reason: decision.reason,

            elapsedMs:
                Date.now() - startedAt,
        });

        return decision;
    }


    // ----------------------------------------------
    // Serialize separate track evaluations
    // ----------------------------------------------

    function evaluateTrack(
        track,
        options = {}
    ) {
        const evaluation = evaluationTail.then(
            () => evaluateTrackNow(
                track,
                options
            )
        );


        // Recover the queue after both successful
        // and failed evaluations so one failure
        // cannot permanently block subsequent songs.

        evaluationTail = evaluation.then(
            () => undefined,

            () => undefined
        );

        return evaluation;
    }


    // ----------------------------------------------
    // Normal enrichment interface
    // ----------------------------------------------

    async function enrichTrack(track) {
        if (!track) {
            return track;
        }

        const existing = normalizeGenres(
            track.genres
        );


        // Existing populated metadata is handled by
        // the separate bulk reconciliation script.

        if (existing.length > 0) {
            return {
                ...track,

                genres: existing,
            };
        }

        const decision =
            await evaluateTrack(track);

        return {
            ...track,

            genres: decision.genres,
        };
    }


    return {
        evaluateTrack,
        enrichTrack,
    };
}


// --------------------------------------------------
// Production provider configuration
// --------------------------------------------------

function createConfiguredGenreReconciliationService({
    vocabulary = loadGenreVocabulary(),

    timeoutMs = 15000,

    musicBrainzIntervalMs = 3000,

    wikidataIntervalMs = 3000,

    itunesIntervalMs = 4000,
} = {}) {
    const providers = [];

    const wikidataOnly =
        process.env.WIKIDATA_GENRE_ONLY === "true";


    // ----------------------------------------------
    // MusicBrainz
    // ----------------------------------------------

    const musicBrainzEnabled =
        !wikidataOnly &&
        process.env.GENRE_MUSICBRAINZ_ENABLED !== "false" &&
        musicBrainz.isGenreEnrichmentEnabled();

    if (musicBrainzEnabled) {
        const service =
            musicBrainz.createGenreEnrichmentService({
                intervalMs: musicBrainzIntervalMs,
                timeoutMs,
            });

        providers.push({
            name: "musicbrainz",

            lookup: async track => {
                const genres =
                    await service.getGenresForTrack(
                        track
                    );


                // The current Music Vault MusicBrainz
                // adapter does not expose metadata
                // scope through this interface.

                return {
                    genres,

                    scope: "unknown",

                    status: genres.length > 0
                        ? "resolved"
                        : "unavailable-or-no-match",
                };
            },
        });
    }


    // ----------------------------------------------
    // Wikidata
    // ----------------------------------------------

    if (isWikidataEnabled()) {
        const service =
            createWikidataGenreService({
                trackFirst: true,

                intervalMs: wikidataIntervalMs,

                timeoutMs,
            });

        providers.push({
            name: "wikidata",

            lookup: track =>
                service.getGenreEvidence(track),
        });
    }


    // ----------------------------------------------
    // iTunes
    // ----------------------------------------------

    if (!wikidataOnly && isITunesEnabled()) {
        const service =
            createITunesGenreService({
                intervalMs: itunesIntervalMs,

                timeoutMs,

                country:
                    process.env.ITUNES_COUNTRY || "US",
            });

        providers.push({
            name: "itunes",

            lookup: track =>
                service.getGenreEvidence(track),
        });
    }


    debug("Configured providers", {
        providers: providers.map(
            provider => provider.name
        ),

        evaluationMode: "concurrent",

        concurrentTracks: 1,

        musicBrainzIntervalMs,

        wikidataIntervalMs,

        itunesIntervalMs,

        timeoutMs,
    });


    return createGenreReconciliationService({
        providers,
        vocabulary,
    });
}


// --------------------------------------------------
// Exports
// --------------------------------------------------

module.exports = {
    isReconciliationEnabled,

    reconcileGenres,

    createGenreReconciliationService,

    createConfiguredGenreReconciliationService,
};