const mysql = require("mysql2/promise");

const {
    normalizeGenres,
    readStoredGenres,
    isGenreEnrichmentEnabled,
    enrichTrack,
} = require("./genreEnrichmentService");


function isSpotifyTrackId(value) {
    return typeof value === "string" &&
        /^[A-Za-z0-9]{22}$/.test(value);
}


/**
 * Prepare genre metadata before starting the
 * database transaction.
 *
 * External API requests must not hold an open
 * database transaction unnecessarily.
 */
async function prepareTrack(connection, track) {
    const suppliedGenres =
        normalizeGenres(track.genres);

    const normalizedTrack = {
        ...track,
        genres: suppliedGenres,
    };

    if (
        suppliedGenres.length > 0 ||
        !isGenreEnrichmentEnabled()
    ) {
        return normalizedTrack;
    }

    // Avoid an unnecessary external lookup when
    // this song already has genres in MySQL.
    const [existingRows] = await connection.execute(
        `SELECT genres
         FROM songs
         WHERE spotify_id = ?
         LIMIT 1`,
        [track.spotifyId]
    );

    if (existingRows.length > 0) {
        const existingGenres =
            readStoredGenres(existingRows[0].genres);

        if (existingGenres.length > 0) {
            return {
                ...normalizedTrack,
                genres: existingGenres,
            };
        }
    }

    // Automatically enrich songs that do not
    // already contain usable genre metadata.
    return enrichTrack(normalizedTrack);
}


async function persistSpotifyTracks(tracks) {
    const uniqueTracks = new Map();

    for (const track of tracks) {
        if (
            track &&
            isSpotifyTrackId(track.spotifyId) &&
            typeof track.title === "string" &&
            typeof track.artistName === "string"
        ) {
            const existing =
                uniqueTracks.get(track.spotifyId);

            // Prefer a duplicate input record
            // that already has genre metadata.
            if (
                existing &&
                normalizeGenres(existing.genres).length > 0 &&
                normalizeGenres(track.genres).length === 0
            ) {
                continue;
            }

            uniqueTracks.set(
                track.spotifyId,
                track
            );
        }
    }

    if (uniqueTracks.size === 0) {
        return 0;
    }

    const connection = await mysql.createConnection({
        host: process.env.DB_HOST,

        port: Number(
            process.env.DB_PORT || 3306
        ),

        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
    });

    try {
        const preparedTracks = [];

        // Sequential processing allows artist-level
        // caching to reduce MusicBrainz requests.
        for (const track of uniqueTracks.values()) {
            const preparedTrack =
                await prepareTrack(connection, track);

            preparedTracks.push(preparedTrack);
        }

        await connection.beginTransaction();

        try {
            for (const track of preparedTracks) {
                await connection.execute(
                    `INSERT INTO songs (
                        spotify_id,
                        title,
                        artist_id,
                        artist_name,
                        album_id,
                        album_name,
                        album_image_url,
                        genres,
                        duration_ms,
                        explicit,
                        spotify_url
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)

                    ON DUPLICATE KEY UPDATE

                        genres = CASE

                            WHEN (
                                songs.genres IS NULL

                                OR (
                                    JSON_TYPE(songs.genres)
                                        = 'ARRAY'

                                    AND JSON_LENGTH(songs.genres)
                                        = 0
                                )
                            )

                            AND JSON_TYPE(VALUES(genres))
                                = 'ARRAY'

                            AND JSON_LENGTH(VALUES(genres))
                                > 0

                            THEN VALUES(genres)

                            ELSE songs.genres

                        END`,

                    [
                        track.spotifyId,
                        track.title,
                        track.artistId ?? null,
                        track.artistName,
                        track.albumId ?? null,
                        track.albumName ?? null,
                        track.albumImageUrl ?? null,

                        JSON.stringify(
                            normalizeGenres(track.genres)
                        ),

                        Number.isInteger(track.durationMs)
                            ? track.durationMs
                            : null,

                        track.explicit === true ? 1 : 0,

                        track.spotifyUrl ?? null,
                    ]
                );
            }

            await connection.commit();

        } catch (error) {
            await connection.rollback();

            throw error;
        }

        return uniqueTracks.size;

    } finally {
        await connection.end();
    }
}


module.exports = {
    isSpotifyTrackId,
    persistSpotifyTracks,
};