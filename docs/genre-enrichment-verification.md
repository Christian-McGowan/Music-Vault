# Sprint 6 — Genre Enrichment and Preference Verification

**Allison Yu | CPSC 491-05 | Music Vault (Group 8 → Group 1) | December 17, 2026**

## Scope and disposition

Development-level implementation and verification are complete for preference entry validation, missing-genre enrichment, provider concurrency and local dummy-track cleanup. Release review/merge and a fresh end-to-end browser regression on the final commit remain unconfirmed. This record summarizes supplied screenshots, terminal output and Allison's confirmations; it is not an independently rerun test report. Jira references: SCRUM-169 (validate preference entries), SCRUM-153 (preference API regression), SCRUM-136 (database persistence and retrieval during end-to-end use). The genre extension supports UC3; confirm its dedicated Jira tracking before merging. The inherited Jira export reflects former assignees, not current assignment status.

## Automated tests

| Stage | Passing suites | Passing tests | Notes |
|---|---:|---:|---|
| Earlier preference/backend regression | 40 | 302 | One TODO |
| MusicBrainz stage | 44 | 346 | One TODO |
| iTunes integration | 48 | 379 | One TODO |
| Priority worker | 51 | 401 | Reported baseline |
| Concurrent provider evaluation | 53 | 416 | One TODO, zero failures |
| After dummy cleanup | Not separately re-reported | 416 | Allison confirmed regression passes |

The repository-wide difference is 114 passing tests (+37.75%); not all tests were individually authored by Allison. The 10 concurrency utility tests and five reconciliation integration tests verify simultaneous provider start, failure isolation, deterministic ordering, track serialization and queue recovery. Earlier preference-specific results were 11 API tests and 14 combined preference/API-model tests passed. Expected mocked Spotify error logs do not indicate failed tests. One pre-existing TODO remains.

Commands recorded during development (from `backend`):

```bash
npm test -- --runInBand --runTestsByPath tests/preferences.test.js src/tests/preferenceModel.test.js
npm test -- --runInBand --runTestsByPath tests/wikidataGenreAccuracy.test.js
npm test -- --runInBand --runTestsByPath tests/itunesGenreService.test.js
npm test -- --runInBand
```

Targeted release rerun (use isolated initialized test DB):

```bash
node --check scripts/genre-enrichment-worker.js
node --check src/services/genreReconciliationService.js
node --check src/services/genreProviderConcurrency.js
npm test -- --runInBand --runTestsByPath tests/genreProviderConcurrency.test.js tests/genreReconciliationConcurrency.test.js
npm test -- --runInBand --runTestsByPath tests/genreEnrichmentWorker.test.js tests/genreWorkerPriority.test.js
npm test -- --runInBand
```

## Manual and integration evidence

| Check | Observed result | Disposition |
|---|---|---|
| MySQL connectivity | App account authenticated; schema accessible on 3306; preference GET returned 200 after configuration repair | Pass |
| Empty and populated preference retrieval | 200; correct user-specific lists; persisted across backend restart | Pass |
| Valid creation / omitted genre | 201 in both cases | Pass |
| Duplicate creation | 409, no extra preference | Pass |
| Invalid song ID (missing, whitespace or numeric) | 400 | Pass |
| Nonexistent user | Originally 500, corrected to 404; regression test passed; no orphan row | Pass after fix |
| Unstored song ID | 404 in earlier inherited contract; real Spotify catalog repair later supports resolvable real tracks | Pass in tested scenarios; do not conflate with current valid-track behavior |
| Preference deletion | Earlier API test and dry run confirmed deletion persisted; real selection shown in later SQL | Pass for earlier build; final browser rerun recommended |
| Live Spotify search / real selection | Rehearsal repair made real track selection possible | Verified in project; catalog repair credited to Christian |
| MusicBrainz | HTTP 200 with resolved genres on some tracks; 503 and cooldowns on others | Partial external availability |
| Wikidata | Live 200 and usable labels; no match on others | Pass with coverage limitation |
| iTunes | Successful matched recording and persisted genre | Pass with coverage limitation |
| Worker priority | Saved preference attempted before catalog entries | Pass |
| Concurrent lookup | Three providers started before completion | Pass |
| Selected preference preserved with missing genre | SQL showed saved preference with empty genres | Pass |
| Selection speed | Allison reported noticeable improvement | Qualitative pass; no measured POST benchmark |
| Real recommendations | Earlier browser screenshots showed populated cards and scores after enrichment | Pass for observed run; final catalog output not independently reverified |
| Local dummy cleanup | Allison confirmed no remaining non-Spotify-format rows and regression still passed | Pass by user confirmation |

## Catalog coverage snapshots

| Snapshot | Spotify-format tracks | Populated | Missing | Coverage |
|---|---:|---:|---:|---:|
| Initial missing metadata | 13 | 0 | 13 | 0.00% |
| Manual classification baseline | 13 | 13 | 0 | 100.00% |
| Expanded catalog | 28 | 13 | 15 | 46.43% |
| Three-provider stage | 83 | 41 | 42 | 49.40% |
| Priority worker | 100 | 58 | 42 | 58.00% |
| Concurrent stage | 104 | 76 | 28 | 73.08% |
| Latest supplied SQL snapshot | 112 | 83 | 29 | 74.11% |

The last two snapshots differ by eight tracks and seven populated records. From 58.00% to 74.11% is +16.11 percentage points. The catalog changed and includes earlier manual classifications; this is a coverage trend, not a controlled experiment or automatic-only success rate. Coverage measures presence of nonempty JSON arrays, not correctness. The latest screenshot of preference 380 linked to song 464 shows `['rock']` and Ready. Earlier selected songs remained saved even when genres were missing. Later cleanup confirmation establishes zero remaining non-Spotify-format records, not a newly measured coverage denominator.

## Performance observations

Earlier reviewed concurrent logs showed a mean observed reconciliation duration of approximately 11.00 s versus an estimated sequential sum of approximately 11.67 s (about 5.7% lower). This is an arithmetic estimate, not a paired benchmark. The observed bottleneck was Wikidata (multiple scope queries); MusicBrainz often returned quickly during cooldown, and iTunes was comparatively quick. The estimates exclude worker polling and do not measure POST selection latency. Ten logged evaluations were deferred; do not infer that concurrency alone resolved the coverage gap. Before claiming a numeric selection improvement, record five new and five already-cataloged tracks' POST latency, using the same setup and separating cached versus uncached samples. Record median and range with the raw values.

## Reproducible database checks

Use the intended local schema (Allison's was `music_vault`). All of these are read-only.

```sql
SELECT DATABASE();
SELECT COUNT(*) AS spotify_format_tracks,
       COUNT(CASE WHEN JSON_TYPE(genres)='ARRAY' AND JSON_LENGTH(genres)>0 THEN 1 END) AS populated,
       COUNT(CASE WHEN genres IS NULL OR (JSON_TYPE(genres)='ARRAY' AND JSON_LENGTH(genres)=0) THEN 1 END) AS missing,
       ROUND(100.0 * COUNT(CASE WHEN JSON_TYPE(genres)='ARRAY' AND JSON_LENGTH(genres)>0 THEN 1 END)/NULLIF(COUNT(*),0),2) AS coverage_pct
FROM songs WHERE spotify_id REGEXP '^[A-Za-z0-9]{22}$';
SELECT id, spotify_id, title FROM songs WHERE spotify_id NOT REGEXP '^[A-Za-z0-9]{22}$';
SELECT 'Duplicate Spotify IDs' AS integrity_check, COUNT(*) AS violations
FROM (SELECT spotify_id FROM songs GROUP BY spotify_id HAVING COUNT(*)>1) d
UNION ALL SELECT 'Duplicate preferences', COUNT(*)
FROM (SELECT user_id,song_id FROM user_song_preferences GROUP BY user_id,song_id HAVING COUNT(*)>1) d
UNION ALL SELECT 'Orphaned preferences', COUNT(*) FROM user_song_preferences p
LEFT JOIN users u ON u.user_id=p.user_id LEFT JOIN songs s ON s.id=p.song_id
WHERE u.user_id IS NULL OR s.id IS NULL
UNION ALL SELECT 'Invalid genre formats', COUNT(*) FROM songs
WHERE genres IS NOT NULL AND JSON_TYPE(genres)<>'ARRAY';
```

Latest supplied integrity screenshot: zero duplicate Spotify IDs, zero duplicate preferences, zero orphans, zero invalid genre formats (4/4). The check does not establish that every genre string is semantically correct. For preference verification, substitute the configured development user ID in the query below.

```sql
SELECT p.id AS preference_id,s.id AS song_id,s.title,s.artist_name,s.genres
FROM user_song_preferences p JOIN songs s ON s.id=p.song_id
WHERE p.user_id='REPLACE_WITH_LOCAL_DEVELOPMENT_UUID' ORDER BY p.id DESC;
```

## Final release gates

- [x] Backend regression reported passing after cleanup (416).
- [x] Four integrity checks recorded as zero violations.
- [x] No remaining dummy songs confirmed.
- [x] Selected real song persisted in latest screenshot.
- [ ] Verify real-song select, refresh, delete, refresh on final commit; confirm recommendations contain no dummy songs.
- [ ] Confirm actual changed files, branch sync, secret scan, CI and teammate review; merge via reviewed PR only.
- [ ] Record selection latency if making a quantitative performance claim.
- [ ] Confirm dedicated Jira issue or link for the additional enrichment scope.

## Evidence register

Retain the original screenshots/terminal outputs with the course submission: 112/83/29/74.11% SQL screenshot; four zero-violation integrity checks; saved real preference screenshot; 53-suite/416-test regression output; concurrent provider startup/timing logs; user confirmation of zero dummy songs and post-cleanup regression. The raw screenshots are not embedded here, and the latest complete source and Git diff were not available to independently reproduce results. No CI success or peer approval is asserted.
