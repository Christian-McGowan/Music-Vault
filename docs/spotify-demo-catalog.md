# Spotify Catalog Setup for the Final Demonstration

## Purpose

The recommendation engine retrieves candidate songs from MySQL.

This catalog importer populates the existing database with real
Spotify songs, allowing the recommendation workflow to display
actual artists, album artwork, durations, and Spotify URLs.

The preference route also retrieves and stores previously unknown
Spotify tracks before saving them as user preferences.

## Prerequisites

- MySQL running with the Music Vault database schema.
- Node.js 24 and installed backend dependencies.
- Valid Spotify credentials in backend/.env.
- Working backend database configuration.

Never commit Spotify credentials or database passwords.

## Import a demonstration catalog

From the backend directory:

    node scripts/import-spotify-catalog.js \
      "artist:Beyonce" \
      "Beyonce Dangerously In Love" \
      "Beyonce Renaissance" \
      "artist:Nujabes" \
      "Nujabes Modal Soul"

Additional artists and search queries can be supplied.

The importer preserves existing songs and preferences and
avoids duplicate song records.

## Demonstration workflow

1. Start the backend and frontend.
2. Open Select Songs.
3. Search for a real Spotify song.
4. Select a song and confirm it appears under Your Picks.
5. Refresh to verify persistence.
6. Click Get Recommendations.
7. Confirm ranked recommendations and available artwork.
8. Click Download CSV.
9. Open the downloaded file and compare it with the results.

## Important limitations

- Recommendation candidates come from the local MySQL catalog.
- Importing tracks does not automatically select them as preferences.
- Genre and popularity metadata may be unavailable.
- Existing synthetic test records are preserved.
- The current demonstration uses the configured development user.
- Fixture-specific integration tests require their isolated
  original dataset, not the expanded demonstration catalog.
- No changes are made to recommendation scoring or the CSV schema.

## Sprint 6 contribution

Christian McGowan - Final presentation integration and readiness.

This repair addresses the song-selection blocker discovered
during rehearsal and supports UC3 through UC6.
