# Sprint 6 — UC3 Preference Validation and Technical Verification

**Author:** Allison Yu | **Course:** CPSC 491-05, Fall 2026  
**Date:** December 10, 2026 | **Branch:** `aj-dev`  
**Project:** Music Vault, inherited from Group 8 by Group 1  
**Jira:** SCRUM-169, SCRUM-153, SCRUM-136

## 1. Scope and environment

My individual contribution restores the documented Preference API behavior for nonexistent users, adds regression tests, and verifies persistent preferences and their integration with the inherited recommendation and frontend functionality. No database migration, public API contract change, new dependency, or production frontend change is needed.

| Component | Verified environment |
| --- | --- |
| Platform | Windows / PowerShell |
| MySQL | 8.0.46, database `music_vault`, port 3306 |
| DB account | `musicvault_user@localhost` |
| Express | localhost:5000 |
| Vite | localhost:3000 (browser network evidence) |
| Verification | Jest, Supertest, curl.exe, MySQL Workbench, browser Developer Tools |

MySQL service and application account authentication initially blocked retrieval. I restored the service and corrected local credentials/configuration; the original 1 user, 4 songs and 1 preference were preserved. GET preferences changed from HTTP 500 to 200. This was an environment repair, separate from the application defect below. No credentials should be committed.

The uploaded `preferenceApi.js` uses `VITE_API_BASE_URL` with a fallback of `http://127.0.0.1:5001`; `api.js` uses the configured variable directly. The actual browser requests used port 5000. The comment in `preferenceApi.js` referring to in-memory persistence is outdated relative to verified MySQL behavior; neither service was modified for this repair.

## 2. SCRUM-169 — Implementation and decision

The inherited `docs/preference-api-contract.md` requires HTTP 404, `User not found.`, for an otherwise valid preference submitted for a nonexistent user. Before the fix, POST with the absent user `22222222-2222-4222-8222-222222222222` and existing song `demo-candidate-003` returned HTTP 500, `Unable to create preference.` SQL verified the user was absent and the total preference count remained three. The exact original backend exception was not captured.

| Alternative | Benefit | Tradeoff |
| --- | --- | --- |
| Explicit MySQL user-existence lookup | Predictable 404, independent of exception formatting | One indexed read before insertion |
| Refine existing foreign-key error handler | No extra query | Requires confirming original exception; coupled to driver error behavior |
| Use existing in-memory user model | Reuse existing code | Not authoritative for MySQL preference ownership |

Selected explicit database-backed validation, preserving the existing song lookup and schema constraints.

| File | My contribution |
| --- | --- |
| `backend/src/models/preferenceModel.js` | Added/exported `preferenceUserExists(userId)` using parameterized `SELECT 1 FROM users WHERE user_id = ? LIMIT 1`. |
| `backend/src/routes/preferenceRoutes.js` | Checks user existence after song resolution, before insertion; returns HTTP 404 `User not found.` when absent. |
| `backend/tests/preferences.test.js` | Added two database-backed tests for nonexistent users and unpersisted songs, with no-invalid-write assertions. |

| Case | Before | After |
| --- | --- | --- |
| Missing user, valid song | 500 | 404 — User not found. |
| Duplicate | 409 | 409 |
| Unpersisted song | 404 | 404 — Song not found. |
| Test and demo user retrieval | 200 | 200; selections preserved |

The database remains authoritative for integrity. The inherited foreign-key fallback is broad and a race between lookup and insert remains possible. The repair is referential validation, not authentication or authorization. Missing local songs returning 404 is the documented behavior; new Spotify song persistence is a separate unverified integration.

## 3. SCRUM-153 — Manual regression results

| ID | Scenario | Expected HTTP | Latest actual | Disposition |
| --- | --- | ---: | ---: | --- |
| PREF-01 | Retrieve seeded preference | 200 | 200 | Pass after environment recovery |
| PREF-02 | Retrieve empty list | 200 | 200 | Pass |
| PREF-03 | Create valid preference | 201 | 201 | Pass |
| PREF-04 | Create without genre | 201 | 201 | Pass; genre null on creation |
| PREF-05 | Reject duplicate | 409 | 409 | Pass; retested |
| PREF-06 | Reject missing songId | 400 | 400 | Pass |
| PREF-07 | Reject whitespace-only songId | 400 | 400 | Pass |
| PREF-08 | Reject numeric songId | 400 | 400 | Pass |
| PREF-09 | Reject nonexistent user | 404 | 404 | Pass after fix; previously 500 |
| PREF-10 | Reject unpersisted song | 404 | 404 | Pass; retested |
| PREF-11 | Retrieve updated preferences | 200 | 200 | Pass; retested |
| PREF-12 | Verify user-specific retrieval | 200 | 200 | Pass; retested |
| PREF-13 | Delete existing preference | 200 | — | Not run manually; automated equivalent passed |
| PREF-14 | Delete nonexistent preference | 404 | — | Not run manually; automated equivalent passed |

Initial baseline after environment recovery: 11/12 passed (91.7%). Latest disposition: 12/12 executed manual cases passed (100%). This combines initial successful cases and targeted post-fix retests, not a fresh rerun of all 12 cases. Optional manual deletion cases are excluded.

## 4. Automated regression results

Commands run from `backend`:

```powershell
npm test -- --runInBand --runTestsByPath tests/preferences.test.js
npm test -- --runInBand --runTestsByPath tests/preferences.test.js src/tests/preferenceModel.test.js
npm test -- --runInBand
```

| Run | Suites passed | Tests passed | Failed | TODO | Time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Preference API | 1/1 | 11 | 0 | 0 | 3.09 s |
| Combined preference API/model | 2/2 | 14 | 0 | 0 | 1.634 s |
| Full backend | 40/40 | 302 | 0 | 1 | 5.024 s |

Full run: 303 total, 302 passed, 1 TODO, zero failed. Targeted suites are included in the full run; do not add counts. Two newly authored automated tests increased the Preference API suite from 9 to 11 (22.2% increase in test count, not measured code coverage). The remaining coverage is inherited or teammate-authored.

New passing tests:
- POST /api/preferences rejects a nonexistent user without creating a preference
- POST /api/preferences rejects an unpersisted song without creating a preference

Existing deletion tests passed. Spotify route error messages appeared in a passing suite; they do not establish live Spotify availability. A pre-fix automated failing run was not supplied; manual HTTP evidence establishes the original failure.

## 5. SCRUM-136 — Persistence and retrieval

Created an isolated SQL user fixture (`33333333-3333-4333-8333-333333333333`, `allison-sprint6-test@example.com`) and saved two preferences via the actual API, not direct preference INSERTs. Preserved original demo user `11111111-1111-4111-8111-111111111111`.

| User | Preference ID at capture | Internal song ID | Spotify ID | Song |
| --- | ---: | ---: | --- | --- |
| Demo | 1 | 1 | demo-preferred-001 | Test Rock Song |
| Allison test | 2 | 2 | demo-candidate-001 | Another Rock Song |
| Allison test | 3 | 3 | demo-candidate-002 | Rock Discovery |

| Verification | Actual result |
| --- | --- |
| Initial isolated preferences | 0 |
| API-created associations | 2; both HTTP 201 |
| Final recorded counts | 2 users, 4 songs, 3 preferences |
| Invalid-user associations | 0 |
| Duplicate associations | 0 |
| Orphaned associations | 0 |
| Original demo preference | Preserved |
| Express restart | Both isolated-user preferences retrieved afterward |

IDs are observed fixture values, not guaranteed across databases. User-specific retrieval does not establish authorization.

### Recommendation handoff

SQL candidate exclusion for the isolated user returned Test Rock Song (ID 1) and Unrelated Song (ID 4).

| User | HTTP | Actual recommendations | Saved songs excluded |
| --- | ---: | --- | --- |
| Isolated | 200 | Test Rock Song, score 75 | Yes |
| Original demo | 200 | Another Rock Song, 75; Rock Discovery, 30 | Yes |

Unrelated Song was an eligible SQL candidate but was not returned in the final response; the specific filtering/scoring reason was not independently established. This verifies integration with the existing recommendation implementation, not authorship of the algorithm.

## 6. Browser integration evidence

| Check | Actual evidence | Result |
| --- | --- | --- |
| Saved preferences render | Select Songs > Your Picks: 2; Another Rock Song and Rock Discovery | Pass |
| Live preference request | GET `/api/preferences/33333333-3333-4333-8333-333333333333` at localhost:5000 returns 200; repeated request shows 304 | Pass |
| Recommendation rendering | Test Rock Song, Example Artist, rock, 75% match, duration 3:20 | Pass |
| Browser recommendation request | GET `/api/recommendations/33333333-3333-4333-8333-333333333333`, 304 Not Modified | Pass; cache revalidation, direct API previously returned 200 and matching data |
| Explicit browser refresh persistence | Saved picks and repeated requests visible; recommendation rendered with revalidation | Supporting evidence; separate before/after hard-refresh capture not supplied |
| Fresh Spotify search and selection | No successful live evidence supplied | Blocked/unverified |

HTTP 304 is normal cache revalidation, not a server failure. The synthetic song has missing artwork and metadata; the placeholder and Not available fields are consistent with this fixture.

## 7. Evidence index

Attach original screenshots/logs to Jira or the final report. These are descriptive labels, not repository file paths.

| ID | Evidence | Jira |
| --- | --- | --- |
| E01 | Schema, constraints, seed counts and integrity | 136, 169 |
| E02 | MySQL recovery and GET 500 to 200 | 136, 153 |
| E03 | Isolated fixture, POST 201, preference JOIN | 136, 153 |
| E04 | Manual validation and duplicate responses | 153, 169 |
| E05 | Absent user lookup, pre-fix 500, post-fix 404 | 169 |
| E06 | Post-fix counts and zero invalid/duplicate/orphaned records | 136, 169 |
| E07 | API Jest 11/11 | 153 |
| E08 | Combined Jest 14/14 (`SCRUM-153_Combined_Preference_Regression_Tests` screenshot) | 153 |
| E09 | Full Jest 40 suites, 302 passed, 1 TODO | 153 |
| E10 | Restart and retrieval of both preferences | 136 |
| E11 | SQL candidate pool and both recommendation API responses | 136 |
| E12 | Your Picks and HTTP 200 preference request | 136 |
| E13 | 75% recommendation card and HTTP 304 network request | 136 |

## 8. Individual contribution and remaining gates

| Jira | Estimate | Verified outcome | Recommended disposition |
| --- | ---: | --- | --- |
| SCRUM-169 | 3 SP | Targeted missing-user repair verified | Ready for Review for repaired scope; live Spotify criterion unverified if required |
| SCRUM-153 | 1 SP | Manual/automated regression and two new tests | Ready for Review |
| SCRUM-136 | 1 SP | Persistence, restart, recommendation and browser rendering verified | Ready for Review for verified scope; confirm explicit refresh if required |

My authored work spans database access, backend validation, tests and documentation. Browser verification is not authorship of frontend code; local recovery is not a CI pipeline change. No streaming changes are appropriate for this inherited UC3 scope. Semester-wide coverage is assessed alongside the earlier Soundwave work.

Remaining gates: explicit cache-disabled refresh if required, live Spotify search/selection if restored, branch sync and diff review, secret exclusion, peer review and CI/merge confirmation. One backend TODO remains. No Jira status changes or review approvals are claimed. Sprint 6 submission is December 10; final demo December 17. The syllabus schedule takes precedence over the original Soundwave roadmap.
