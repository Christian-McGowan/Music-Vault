const musicBrainz = require(
    "./musicBrainzGenreService"
);

const {
    isWikidataEnabled,
    createWikidataGenreService,
} = require("./wikidataGenreService");

const {
    isITunesEnabled,
} = require("./itunesGenreService");

const {
    isReconciliationEnabled,
    createConfiguredGenreReconciliationService,
} = require("./genreReconciliationService");

const {
    normalizeGenres,
    readStoredGenres,
} = musicBrainz;


// --------------------------------------------------
// Configuration
// --------------------------------------------------

function isWikidataOnlyMode() {
    return (
        process.env.NODE_ENV !== "test" &&
        process.env.WIKIDATA_GENRE_ONLY === "true"
    );
}


function isGenreEnrichmentEnabled() {
    if (isWikidataOnlyMode()) {
        return isWikidataEnabled();
    }

    if (isReconciliationEnabled()) {
        return (
            (
                process.env.GENRE_MUSICBRAINZ_ENABLED !== "false" &&
                musicBrainz.isGenreEnrichmentEnabled()
            ) ||
            isWikidataEnabled() ||
            isITunesEnabled()
        );
    }

    return (
        musicBrainz.isGenreEnrichmentEnabled() ||
        isWikidataEnabled()
    );
}


function debug(message, details = {}) {
    if (
        process.env.GENRE_ENRICHMENT_DEBUG !== "true"
    ) {
        return;
    }

    console.log(
        `[Genre Providers] ${message}`,
        details
    );
}


// --------------------------------------------------
// Combined service factory
// --------------------------------------------------

function createGenreEnrichmentService({
    primaryService,

    fallbackService,

    fallbackEnabled,

    fallbackOnly,

    reconciliationService,

    reconciliationEnabled,

    wikidataOptions = {},

    ...musicBrainzOptions
} = {}) {
    function shouldUseFallback() {
        return fallbackEnabled === undefined
            ? isWikidataEnabled()
            : Boolean(fallbackEnabled);
    }

    function shouldUseFallbackOnly() {
        return fallbackOnly === undefined
            ? isWikidataOnlyMode()
            : Boolean(fallbackOnly);
    }

    function shouldReconcile() {
        if (shouldUseFallbackOnly()) {
            return false;
        }

        if (reconciliationEnabled !== undefined) {
            return Boolean(reconciliationEnabled);
        }

        // Preserve existing injected-provider tests and
        // the older backfill's HTTP instrumentation.
        if (
            primaryService ||
            fallbackService ||
            musicBrainzOptions.fetchImpl
        ) {
            return false;
        }

        return isReconciliationEnabled();
    }


    const primary =
        primaryService ||
        musicBrainz.createGenreEnrichmentService(
            musicBrainzOptions
        );

    const fallback =
        fallbackService ||
        createWikidataGenreService({
            ...(
                shouldUseFallbackOnly()
                    ? musicBrainzOptions
                    : {}
            ),

            ...wikidataOptions,
        });


    let reconciler = reconciliationService || null;


    function getReconciler() {
        if (!reconciler) {
            reconciler =
                createConfiguredGenreReconciliationService({
                    timeoutMs: 5000,
                });
        }

        return reconciler;
    }


    // ----------------------------------------------
    // Traditional provider fallback
    // ----------------------------------------------

    async function tryProvider(
        provider,
        providerName,
        track
    ) {
        try {
            const enriched =
                await provider.enrichTrack(track);

            const genres =
                normalizeGenres(
                    enriched?.genres
                );

            debug("Provider completed", {
                provider: providerName,

                spotifyId: track.spotifyId,

                genresFound: genres.length,
            });

            return genres;

        } catch (error) {
            debug("Provider failed", {
                provider: providerName,

                spotifyId: track.spotifyId,

                message: error.message,
            });

            return [];
        }
    }


    async function getGenresForTrack(track) {
        if (!track) {
            return [];
        }

        const existingGenres =
            normalizeGenres(track.genres);

        if (existingGenres.length > 0) {
            return existingGenres;
        }


        // ------------------------------------------
        // New reconciliation mode
        // ------------------------------------------

        if (shouldReconcile()) {
            try {
                const result =
                    await getReconciler().evaluateTrack(
                        track
                    );

                return normalizeGenres(
                    result.genres
                );

            } catch (error) {
                console.warn(
                    "[Genre Providers] " +
                    "Reconciliation unavailable:",
                    error.message
                );

                // Metadata failure must not prevent
                // song or preference persistence.
                return [];
            }
        }


        // ------------------------------------------
        // Original MusicBrainz fallback behavior
        // ------------------------------------------

        if (!shouldUseFallbackOnly()) {
            const primaryGenres =
                await tryProvider(
                    primary,
                    "musicbrainz",
                    track
                );

            if (primaryGenres.length > 0) {
                debug("Genres resolved", {
                    source: "musicbrainz",
                    spotifyId: track.spotifyId,
                    genres: primaryGenres,
                });

                return primaryGenres;
            }
        }


        // ------------------------------------------
        // Original Wikidata fallback behavior
        // ------------------------------------------

        if (shouldUseFallback()) {
            debug("Trying fallback provider", {
                provider: "wikidata",
                spotifyId: track.spotifyId,
            });

            const fallbackGenres =
                await tryProvider(
                    fallback,
                    "wikidata",
                    track
                );

            if (fallbackGenres.length > 0) {
                debug("Genres resolved", {
                    source: "wikidata",
                    spotifyId: track.spotifyId,
                    genres: fallbackGenres,
                });

                return fallbackGenres;
            }
        }

        debug("No genres resolved", {
            spotifyId: track.spotifyId,
        });

        return [];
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
// Default service and exports
// --------------------------------------------------

const defaultService =
    createGenreEnrichmentService();


module.exports = {
    ...musicBrainz,

    normalizeGenres,

    readStoredGenres,

    isGenreEnrichmentEnabled,

    createGenreEnrichmentService,

    getGenresForTrack:
        defaultService.getGenresForTrack,

    enrichTrack:
        defaultService.enrichTrack,
};