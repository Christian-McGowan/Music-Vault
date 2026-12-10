const db = require("../../config/db");

const {
    mapSongRowToSong,
} = require("../utils/songMapper");

// Maintain the existing function name for compatibility
// with existing routes and tests.
//
// Both preference and candidate songs now use the same mapper.

const mapPreferenceRowToSong = mapSongRowToSong;


// SCRUM-169: Verify that the preference owner exists
// in the MySQL users table before creating a preference.
async function preferenceUserExists(userId) {
    const [rows] = await db.execute(
        `SELECT 1
         FROM users
         WHERE user_id = ?
         LIMIT 1`,
        [userId]
    );

    return rows.length > 0;
}


async function createPreference(userId, songId) {
    const [result] = await db.execute(
        `INSERT INTO user_song_preferences (user_id, song_id)
         VALUES (?, ?)`,
        [userId, songId]
    );

    return result.insertId;
}


async function getPreferencesByUser(userId) {
    const [rows] = await db.execute(
        `SELECT
            usp.id,
            usp.user_id,
            usp.song_id,
            s.spotify_id,
            s.title,
            s.artist_id,
            s.artist_name,
            s.genres,
            s.album_id,
            s.album_name,
            s.album_image_url,
            s.duration_ms,
            s.explicit,
            s.spotify_url,
            usp.created_at
         FROM user_song_preferences usp
         JOIN songs s
            ON s.id = usp.song_id
         WHERE usp.user_id = ?`,
        [userId]
    );

    return rows;
}


async function deletePreferenceById(id) {
    const [result] = await db.execute(
        `DELETE FROM user_song_preferences
         WHERE id = ?`,
        [id]
    );

    return result.affectedRows;
}


module.exports = {
    preferenceUserExists,
    createPreference,
    getPreferencesByUser,
    deletePreferenceById,
    mapPreferenceRowToSong,
};