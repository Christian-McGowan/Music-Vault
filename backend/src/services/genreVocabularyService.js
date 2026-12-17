const fs = require("node:fs");
const path = require("node:path");

const GENRE_ALIASES = Object.freeze({
    "pop music": "pop",
    "rock music": "rock",
    "electronic music": "electronic",
    "korean pop": "k-pop",
    "japanese pop": "j-pop",
    "japanese rock": "j-rock",
    "hip-hop": "hip hop",
    "hip hop music": "hip hop",
    "rhythm and blues": "r&b",
    "dance pop": "dance-pop",
});

const EXCLUDED_LABELS = new Set([
    "music",
    "unknown",
    "not available",
    "uncategorized",
    "other",
]);


function normalizeLabel(value) {
    if (typeof value !== "string") {
        return "";
    }

    return value
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[‐‑–—]/g, "-")
        .replace(/\s+/g, " ")
        .trim();
}


function canonicalizeGenre(value) {
    const normalized = normalizeLabel(value);

    if (
        !normalized ||
        EXCLUDED_LABELS.has(normalized)
    ) {
        return "";
    }

    return Object.hasOwn(GENRE_ALIASES, normalized)
        ? GENRE_ALIASES[normalized]
        : normalized;
}


function createGenreVocabulary(labels) {
    const vocabulary = new Set(
        Array.from(labels || [])
            .map(canonicalizeGenre)
            .filter(Boolean)
    );

    function isValidGenre(value) {
        const canonical = canonicalizeGenre(value);

        return Boolean(canonical) &&
            vocabulary.has(canonical);
    }

    function validateGenres(genres) {
        if (!Array.isArray(genres)) {
            return [];
        }

        return [
            ...new Set(
                genres
                    .map(canonicalizeGenre)
                    .filter(isValidGenre)
            ),
        ];
    }

    return {
        size: vocabulary.size,
        isValidGenre,
        validateGenres,
    };
}


function loadGenreVocabulary(
    filename = process.env.GENRE_VOCABULARY_PATH ||
        path.resolve(
            __dirname,
            "../../data/musicbrainz-genres.txt"
        )
) {
    if (!fs.existsSync(filename)) {
        throw new Error(
            "MusicBrainz genre vocabulary is missing. " +
            "Download it before enabling reconciliation."
        );
    }

    const contents = fs.readFileSync(
        filename,
        "utf8"
    );

    const labels = contents
        .replace(/^\uFEFF/, "")
        .split(/\r?\n/)
        .map(value => value.trim())
        .filter(Boolean);

    if (
        labels.length < 100 ||
        /<!doctype html|<html/i.test(contents)
    ) {
        throw new Error(
            "Genre vocabulary file appears invalid."
        );
    }

    return createGenreVocabulary(labels);
}


module.exports = {
    normalizeLabel,
    canonicalizeGenre,
    createGenreVocabulary,
    loadGenreVocabulary,
};