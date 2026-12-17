/**
 * Concurrent genre provider evaluation.
 *
 * Provider rate limits, caches, request timeouts,
 * and cooldowns remain managed by each provider.
 */

async function collectProviderResults({
    providers,
    evaluateProvider,
    handleFailure,
}) {
    if (!Array.isArray(providers)) {
        throw new TypeError(
            "Providers must be an array."
        );
    }

    if (typeof evaluateProvider !== "function") {
        throw new TypeError(
            "evaluateProvider must be a function."
        );
    }

    if (typeof handleFailure !== "function") {
        throw new TypeError(
            "handleFailure must be a function."
        );
    }

    const names = new Set();

    for (const provider of providers) {
        if (
            !provider ||
            typeof provider.name !== "string" ||
            !provider.name.trim()
        ) {
            throw new TypeError(
                "Each provider must have a valid name."
            );
        }

        if (names.has(provider.name)) {
            throw new Error(
                `Duplicate genre provider: ${provider.name}`
            );
        }

        names.add(provider.name);
    }

    const requests = providers.map(provider =>
        Promise.resolve().then(() =>
            evaluateProvider(provider)
        )
    );

    const settledResults =
        await Promise.allSettled(requests);

    return Promise.all(
        settledResults.map((result, index) => {
            const provider = providers[index];

            if (result.status === "fulfilled") {
                return result.value;
            }

            return handleFailure(
                provider,
                result.reason
            );
        })
    );
}


module.exports = {
    collectProviderResults,
};