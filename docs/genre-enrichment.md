# Automatic Genre Enrichment — Setup and Operations

**Music Vault | CPSC 491-05 | Sprint 6 | Allison Yu | December 17, 2026**

## Purpose and architecture

Spotify track search and catalog persistence work independently of optional genre providers. The observed Spotify artist responses did not contain a `genres` field. This extension supplies missing metadata without forcing song selection to wait for external genre lookups. Christian McGowan's catalog persistence/import repair is an integration dependency, not an individual contribution claimed here.

```mermaid
flowchart TD
    UI[Select Songs] --> API[Express preference API]
    API --> DB[(MySQL songs and preferences)]
    API --> S[Spotify track metadata when required]
    DB --> W[Worker: saved picks first, newest catalog next]
    W --> MB[MusicBrainz]
    W --> WD[Wikidata]
    W --> IT[iTunes Search]
    MB --> R[Collect all settled results]
    WD --> R
    IT --> R
    R --> V[Validate vocabulary and reconcile evidence]
    V -->|Conditional update if missing| DB
    DB --> E[Existing recommendation engine]
```

| Provider | Evidence used | Limitation |
|---|---|---|
| MusicBrainz | Spotify-linked artist/recording relationships and recording search; adapter reports unknown scope to reconciler | Observed 503/cooldowns, sparse matches |
| Wikidata | Exact Spotify track, album and artist identifiers; referenced/preferred genre statements, in that scope order | Missing statements; artist genres are not track truth |
| iTunes Search | Recording title, artist, duration and album matching; primary genre | Broad labels, storefront variation, ambiguous matches |

The worker processes one song at a time, two songs per batch, polling every 15 seconds. Provider calls for the same song overlap via `Promise.allSettled()` and retain deterministic input order. Service-instance serialization prevents overlapping track evaluations; a database advisory lock prevents duplicate instances of the worker against the same MySQL server. The lock does not coordinate every importer/backfill process. Configured request intervals are 3 seconds for MusicBrainz and Wikidata and 4 seconds for iTunes; worker provider request timeout is 15 seconds. Retry delays in the worker are five minutes for deferred songs and 30 minutes for unresolved songs. In-memory retry/cache state may be lost on restart. Respect provider cooldowns and Retry-After independently of worker retry timing.

### Reconciliation rules

- Normalize labels, remove duplicates and validate against the local MusicBrainz genre vocabulary. Reject unsupported or non-genre labels.
- Prefer recording/track evidence over album/release-group evidence, then artist/unknown evidence. Equally strong conflicting classifications must share a genre to produce a consensus.
- Use cross-provider support and existing evidence ranking to choose a primary genre. Never assume the first alphabetically returned artist genre is correct for every track.
- Ordinary enrichment preserves populated genres. The missing-only worker updates a matching record only if its metadata has not changed and genres remain empty. It does not create or delete preferences.
- Explicit reconciliation may reorder or extend existing classifications when evidence warrants it. Replacement requires the explicit mode and agreement of two track-level sources in the supplied implementation. Inspect dry-run results before applying changes. The MusicBrainz adapter currently reports unknown scope, so it cannot alone supply track-level replacement evidence.
- An empty result or conflict is not a reason to guess. Missing genres can remain `[]` or NULL. Displayed primary genre is not proof of track-level correctness. Broad labels such as `pop`, `rock`, or `dance` may be valid yet underspecific.

## Setup (Windows and Linux)

Follow the root README for dependencies, schema, local user, credentials and matching API ports. Use authorized Spotify access and review the current provider data-use terms before reuse or redistribution of metadata. Do not send private user identifiers, credentials or preference histories to genre providers; lookups use track/artist/album metadata. No extra API key was used for these three genre sources in the observed local setup.

Add the following settings to `backend/.env`, replacing the example contact values with a real maintainer contact. Keep secrets in local ignored files. Do not overwrite existing database or Spotify settings.

```dotenv
MUSICBRAINZ_USER_AGENT=MusicVault/1.0 (maintainer-contact@example.com)
WIKIDATA_USER_AGENT=MusicVault/1.0 (maintainer-contact@example.com)
GENRE_RECONCILIATION_ENABLED=true
GENRE_MUSICBRAINZ_ENABLED=false
WIKIDATA_GENRE_FALLBACK=false
WIKIDATA_GENRE_ONLY=false
WIKIDATA_TRACK_FIRST=true
ITUNES_GENRE_ENABLED=false
ITUNES_COUNTRY=US
GENRE_ENRICHMENT_DEBUG=false
```

The server uses the fast-path flags above. Enable all three providers in the dedicated worker terminal using the root README commands. Confirm the checked-out implementation recognizes these flags; the current source for some newer services was not available for independent inspection when this guide was prepared.

### Prepare the genre vocabulary

Expected location: `backend/data/musicbrainz-genres.txt`. If already available and valid, reuse it. Otherwise download once from the MusicBrainz genre list endpoint using the configured contact user agent. Respect throttling; do not download at application startup. The observed successful download contained 2,232 labels; the count may change. Do not overwrite an existing vocabulary on an HTTP error.

From `backend`, native Windows PowerShell:

```powershell
@'
require('dotenv').config({quiet:true});
const fs = require('node:fs/promises');
async function main() {
  const agent = process.env.MUSICBRAINZ_USER_AGENT?.trim();
  if (!agent) throw new Error('Missing MusicBrainz User-Agent');
  const r = await fetch('https://musicbrainz.org/ws/2/genre/all?fmt=txt', {
    headers: {'User-Agent':agent, Accept:'text/plain'},
    signal: AbortSignal.timeout(30000)
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}; Retry-After: ${r.headers.get('Retry-After') || 'not supplied'}`);
  const text = await r.text();
  const labels = text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if (labels.length < 100 || /<!doctype html|<html/i.test(text)) throw new Error('Invalid vocabulary');
  await fs.mkdir('data',{recursive:true});
  await fs.writeFile('data/musicbrainz-genres.txt.tmp',labels.join('\n'),'utf8');
  await fs.rename('data/musicbrainz-genres.txt.tmp','data/musicbrainz-genres.txt');
  console.log('Genres downloaded:',labels.length);
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
'@ | node --input-type=commonjs
Test-Path data/musicbrainz-genres.txt
(Get-Content data/musicbrainz-genres.txt).Count
```

On Linux/WSL, run the same JavaScript between `node --input-type=commonjs <<'JS'` and a closing `JS` line instead of the PowerShell here-string. Then use `test -s data/musicbrainz-genres.txt` and `awk 'END {print NR}' data/musicbrainz-genres.txt` to verify the file. Follow applicable vocabulary licensing/attribution requirements before committing a downloaded dataset.

### Start the three processes

Use the separate native Windows or WSL commands in the [root README](../README.md). Confirm that the Express health check succeeds, the frontend points to the correct port, and the worker startup identifies all three providers and `evaluationMode: concurrent`. Use `--once` for a single batch if desired. Start the worker only after any prior maintenance request cooldown expires. A worker failure should not prevent basic selection and preference retrieval.

## Catalog maintenance

Run maintenance scripts from `backend`, with the continuous worker stopped. Avoid simultaneous provider-consuming operations. Verify the script exists and its current flags before running it; do not create a replacement from memory if your checkout differs.

| Operation | Command | Intended use |
|---|---|---|
| Import tracks | `node scripts/import-spotify-catalog.js "<search query>"` | Populate real candidate catalog |
| Preview missing genres | `node scripts/backfill-spotify-genres.js --dry-run --limit=5` | No writes |
| Apply missing genres | `node scripts/backfill-spotify-genres.js --apply --limit=5` | Save available labels, keep existing genres |
| Resume batch | Append `--after-id=<last completed ID>` | Only after the cooldown; do not skip deferred rows permanently |
| Preview existing classifications | `node scripts/reconcile-song-genres.js --dry-run --limit=100` | Compare existing classifications with new evidence |
| Apply reconciliation | Review the script's current supported apply and replacement flags first | Backup and inspect preview before changing populated genres |

The earlier backfill implementation paused a batch on provider failure and emitted a resume command. Later multi-provider behavior may differ; use the current script's output. Do not treat a deferred lookup as a confirmed no-match. The reconciliation script was referenced during development; its current contents and supported apply flags were not supplied for this release package.

### Local dummy song cleanup

This is for an isolated local demo database only. Preserve the optional fixture seed and tests. Stop frontend, backend and worker, export the database in Workbench (structure and data), and select the correct schema. Run the following in the same connection, one statement at a time; review results before committing. Do not disable foreign key checks. If any statement fails, roll back.

```sql
SELECT DATABASE();
START TRANSACTION;
SELECT id, spotify_id, title FROM songs
WHERE spotify_id IN ('demo-preferred-001','demo-candidate-001',
                     'demo-candidate-002','demo-candidate-003');
SELECT usp.id, usp.user_id, usp.song_id
FROM user_song_preferences usp JOIN songs s ON s.id=usp.song_id
WHERE s.spotify_id IN ('demo-preferred-001','demo-candidate-001',
                       'demo-candidate-002','demo-candidate-003');
-- Only proceed once the affected rows are confirmed:
DELETE usp FROM user_song_preferences usp JOIN songs s ON s.id=usp.song_id
WHERE s.spotify_id IN ('demo-preferred-001','demo-candidate-001',
                       'demo-candidate-002','demo-candidate-003');
DELETE FROM songs
WHERE spotify_id IN ('demo-preferred-001','demo-candidate-001',
                     'demo-candidate-002','demo-candidate-003');
SELECT id, spotify_id, title FROM songs
WHERE spotify_id NOT REGEXP '^[A-Za-z0-9]{22}$';
-- Execute COMMIT separately only after verifying the expected deletion.
-- Otherwise execute ROLLBACK.
```

Confirm user accounts and real preference records are preserved. Run regression tests against an isolated test schema; verify the demo schema does not contain reintroduced fixtures afterward. A 22-character ID is a format heuristic, not proof of external authenticity.

## Troubleshooting

| Symptom | Action |
|---|---|
| API health 200, preference route 500 | Check backend log and TCP login with the actual application DB account; health alone does not prove DB connectivity. |
| Selection slow | Verify provider flags are disabled in the web server and enabled only in worker; measure POST latency in browser Network tools. |
| No genres immediately after selection | Expected when enrichment is asynchronous. Check worker priority and DB row; do not reselect solely to trigger genre lookup. |
| MusicBrainz 503 / provider 429 | Respect cooldown/Retry-After, let remaining providers contribute; avoid restarting to clear throttle state. |
| Wikidata HTTP 200 with no genres | Valid response without usable metadata; allow iTunes/MusicBrainz evidence. |
| Conflicting or broad genres | Review reconciliation evidence. Do not blindly overwrite or hardcode artist names. |
| Missing vocabulary | Check the expected data path and download once as described above. |
| Worker lock unavailable | Stop the other worker normally; do not forcibly release another process's lock. |
| Recommendations empty | Check real saved picks and candidate catalog; missing genres may limit similarity. |

See [verification results](genre-enrichment-verification.md) for the recorded local outcomes and SQL checks. Keep `.env`, database dumps, temporary logs and screenshots containing secrets out of Git.
