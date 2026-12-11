const mysql = require("mysql2/promise");

function isSpotifyTrackId(value) {
    return typeof value === "string" &&
        /^[A-Za-z0-9]{22}$/.test(value);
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
            uniqueTracks.set(track.spotifyId, track);
        }
    }

    if (uniqueTracks.size === 0) {
        return 0;
    }

    const connection = await mysql.createConnection({
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
    });

    try {
        await connection.beginTransaction();

        for (const track of uniqueTracks.values()) {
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
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE
                    spotify_id = spotify_id`,
                [
                    track.spotifyId,
                    track.title,
                    track.artistId ?? null,
                    track.artistName,
                    track.albumId ?? null,
                    track.albumName ?? null,
                    track.albumImageUrl ?? null,
                    JSON.stringify(
                        Array.isArray(track.genres)
                            ? track.genres
                            : []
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

        return uniqueTracks.size;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        await connection.end();
    }
}

module.exports = {
    isSpotifyTrackId,
    persistSpotifyTracks,
};
