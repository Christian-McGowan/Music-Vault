# Sprint 6 - Recommendation CSV Export Validation

**Owner:** Christian McGowan

**Course:** CPSC 491-05 - Fall 2026

**Inherited feature:** UC6 - Download CSV File with Results

**Original feature owner:** Bassma Ennarah

## Related Jira Issues

- SCRUM-218: Verify Recommendation Results and CSV Export UI.
- SCRUM-220: Verify CSV Download from the Frontend.
- SCRUM-221: Compare Exported CSV with Displayed Recommendations.
- SCRUM-155: Execute CSV/Analytics Integration Tests.

## Objective

Independently validate and strengthen the inherited recommendation
CSV workflow following the transfer of Music Vault from Group 8
to Group 1.

The export must preserve the established CSV schema, recommendation
ranking, and song metadata while providing a reliable browser
download experience.

## Independently Verified Initial Baseline

The initial local environment was configured using WSL Ubuntu,
Node.js 24.23.0, and MySQL 8.0.46.

The demonstration database contained one user, four songs,
and one saved preference.

Initial verification confirmed:

- Recommendation API returned two ranked recommendations.
- CSV endpoint returned HTTP 200.
- CSV contained all eight expected columns.
- Browser CSV download successfully completed.
- Recommendation insights reported two recommendations,
  two artists, and one genre.
- All 134 inherited frontend tests passed.
- The production frontend build passed.

## SCRUM-220 - Download Reliability

The frontend download service was strengthened by:

- Enforcing exact CSV media-type validation.
- Guaranteeing temporary anchor and object URL cleanup.
- Adding regression tests for invalid response types.
- Adding tests for download initiation and network failures.
- Adding keyboard retry and error recovery coverage.
- Verifying the generated download filename.

Verified post-change results:

- 12 of 12 CSV-specific frontend tests passed.
- 138 of 138 total frontend tests passed.
- All 26 frontend test files passed.
- Production frontend build passed.
- Live browser export request returned HTTP 200.

## SCRUM-221 - Export Data Integrity

The inherited CSV schema specifies the complete ranked
recommendation dataset.

Frontend sorting and filtering affect the visible cards,
not the backend CSV export.

The export interface explains this distinction and displays
the current visible count relative to the full result count.

Export requests regenerate recommendations at download time.
The CSV is not a frozen snapshot of the frontend state.

For controlled comparisons, preferences and candidate songs
must remain unchanged between requests.

## SCRUM-155 - Integration Verification

The live integration validator is:

    python3 scripts/verify-recommendation-export.py

It requires a running backend and the original recommendation
demonstration seed.

The validator checks:

- Recommendation API status and expected ranking.
- CSV media type, attachment headers, and filename.
- Exact CSV column names and ordering.
- Every exported field against the recommendation JSON.
- Exclusion of selected songs and unrelated candidates.
- Missing metadata handling.
- Analytics counts, artist frequencies, genre distribution,
  duration statistics, and similarity score statistics.
- Empty recommendation behavior.
- Invalid user ID responses.
- Stability of the recommendation dataset during verification.

An actual browser-downloaded CSV can also be checked:

    python3 scripts/verify-recommendation-export.py \
      --csv-file /path/to/musicvault-recommendations.csv

The validator does not modify database records.

## Expected Demonstration Fixture

| Recommendation | Similarity | Duration |
|---|---:|---:|
| Another Rock Song | 75 | 205000 ms |
| Rock Discovery | 30 | 250000 ms |

Expected analytics:

- Total recommendations: 2
- Unique artists: 2
- Unique genres: 1
- Average similarity: 52.5
- Average duration: 227500 ms
- Rock genre assignments: 2

These values are specific to the original seeded demonstration
dataset and must not be presented as universal results.

## CI Quality Gates

The MusicVault CI workflow retains the existing required
GitHub Actions job names.

Frontend regression tests run before the frontend build.

The backend job runs the inherited test suite and then starts
the actual Express application against an isolated seeded
MySQL database for live integration verification.

A failure in either validation prevents its CI job from passing.

## Sprint 6 Local Validation Results

Recorded December 8, 2026.

| Validation | Actual Result |
|---|---|
| SCRUM-220 CSV regression tests | 12/12 passed |
| SCRUM-221 export scope tests | 3/3 passed |
| Total CSV-specific frontend tests | 15/15 passed |
| Application navigation tests | 5/5 passed independently |
| Full frontend regression suite | 146/146 passed |
| Frontend test files | 28/28 passed |
| Production frontend build | Passed |
| Live HTTP integration assertions | 50/50 passed |
| Integration assertions including browser CSV | 53/53 passed |
| Browser-downloaded CSV | All eight fields verified |
| Recommendation and analytics consistency | Verified |
| Invalid user ID handling | Passed |
| Empty recommendation contract | Passed |

### Individual Contributions

Christian McGowan added seven frontend regression tests
across SCRUM-220 and SCRUM-221, increasing the CSV-specific
frontend test count from eight to fifteen.

The live integration validator independently compares
recommendation JSON, CSV exports, analytics responses,
and an actual browser-downloaded CSV.

Five additional navigation tests were contributed separately
by the team under SCRUM-223.

### CI Execution Stability

Default parallel execution produced a timeout in the
lazy-loaded dashboard navigation test.

All five navigation tests passed independently.
The complete frontend suite passed with two parallel workers.

The frontend CI command is:

    npm test -- --maxWorkers=2 --reporter=dot

No tests were removed, skipped, or weakened.

The underlying cause of the timing failure has not been
conclusively established.

GitHub Actions execution, peer approval, final merge,
and presentation rehearsal require separate verification.

## Final Acceptance Checklist

- [x] Frontend export scope regression tests pass.
- [x] Complete frontend regression suite passes.
- [x] Production frontend build passes.
- [x] Live integration validator passes.
- [x] Actual browser-downloaded CSV matches the export API.
- [ ] Sorting and filtering behavior verified manually.
- [ ] Browser failure and retry behavior verified.
- [ ] GitHub Actions backend checks pass.
- [ ] GitHub Actions frontend checks pass.
- [ ] Final pull request receives peer approval and is merged.
- [ ] Timed UC6 presentation rehearsal succeeds.

Record actual results and evidence before marking these items
complete.

## Final Demonstration Procedure

Presenter: Christian McGowan

Previous presenter: Emmanuel De Guzman

Estimated duration: 1 minute 15 seconds.

1. Receive the Recommendations page from the previous presenter.
2. Confirm that recommendation results have loaded successfully.
3. Reset display controls to All Genres and Highest match first.
4. Identify the visible recommendation scores.
5. Explain that CSV export returns the full ranked dataset.
6. Click Download CSV.
7. Open the newly downloaded CSV in a spreadsheet application.
8. Identify its eight columns.
9. Compare song titles and similarity scores with the displayed
   recommendation results.
10. Explain the CSV reliability improvements and automated
    integration verification performed during Sprint 6.

## Fallback Procedure

If the live Spotify workflow cannot generate suitable results,
use the verified seeded development database after explaining
the change in dataset.

If the browser download fails, attempt recovery and retry.

If the failure persists, identify the limitation and show
previously verified evidence or use the export API directly.

Do not represent a fallback artifact as a successful live
browser download.

## Scope Boundaries

Recommendation scoring changes belong to the UC4 owner.

General recommendation card design and results presentation
belong to the UC5 owner.

CSV export reliability, export data integrity, integration
validation, and UC6 demonstration readiness belong to
Christian McGowan.

The demonstrated workflow uses the configured development user.
It does not establish production authentication or authorization.
