# Sprint 6 — UC3 Final Demonstration and Reproduction Runbook

**Author:** Allison Yu | **Course:** CPSC 491-05, Fall 2026  
**Group:** 1 — inherited Group 8 Music Vault | **Date:** December 10, 2026  
**Final demo:** December 17, 2026, 7:00–8:50 p.m., HUM412 (course session)  
**Jira:** SCRUM-169, SCRUM-153, SCRUM-136  
**Companion:** [UC3 Technical Verification Report](sprint6-uc3-validation.md)

## 1. Demonstration commitment

Demonstrate inherited UC3 preference validation, persistence, retrieval and recommendation handoff using the actual Express API and MySQL. Use the deterministic seeded catalog if live Spotify is unavailable; this is a live local-data workflow, not a demonstration of fresh Spotify search or new track selection.

| Feature | Current responsibility | Implementation status | Live demo |
| --- | --- | --- | --- |
| Preference validation | Allison Yu | Missing-user repair verified | Yes |
| Preference persistence and retrieval | Allison Yu | API, SQL, restart and browser rendering verified | Yes |
| Recommendation handoff | Allison Yu, integration verification | Actual API and browser results verified | Yes |
| Live Spotify search and new song selection | Coordinate with Spotify owner, Konner Rigby | Unverified/blocked | Omit from fallback unless restored and rehearsed |

The previous Group 8 individual owner and exact team demo time allocation are not confirmed in the available evidence. Copy these from the group's inherited demonstration script before submitting the required annotated group-level script. This runbook is individual supporting documentation, not a replacement for the group script.

## 2. Preflight

Use your local development database, never a production or shared database without agreement.

Windows PowerShell:

```powershell
Get-Service MySQL80
Test-NetConnection 127.0.0.1 -Port 3306
```

If the service is stopped, open administrator PowerShell and run `net start MySQL80`. Verify Running and `TcpTestSucceeded : True`.

Confirm local `backend/.env` uses the correct database and application credentials:

```dotenv
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=musicvault_user
DB_NAME=music_vault
```

Set `DB_PASSWORD` locally to your actual password; do not commit it. Preserve Spotify credentials and the backend port.

Start backend and frontend in separate terminals from the repository root:

```powershell
cd backend
npm run dev
```

```powershell
cd frontend
npm run dev
```

The verified environment uses backend port 5000 and frontend port 3000. Open the URL printed by Vite. In the frontend local environment, ensure:

```dotenv
VITE_API_BASE_URL=http://localhost:5000
VITE_DEV_USER_ID=33333333-3333-4333-8333-333333333333
```

Confirm the current checkout supports the development user setting before editing (`git --no-pager grep -n "VITE_DEV_USER_ID" -- frontend`). If the implementation uses a different mechanism, follow that implementation. Restart Vite after local environment changes. Disable mock recommendations if the setting is supported; confirm actual localhost:5000 network requests regardless.

The uploaded preference service defaults to port 5001 without an explicit API base URL; the tested environment uses port 5000.

```powershell
curl.exe -i "http://localhost:5000/api/health"
```

Expected HTTP 200 with `music-vault-api`.

## 3. Verify or prepare fixtures

If the database is entirely fresh, execute inherited `backend/database/schema.sql` followed by `backend/database/seed-recommendation-demo.sql` with `music_vault` selected. Do not rerun the seed when its records exist or run the benchmark seed against the original demo fixture.

In MySQL Workbench:

```sql
USE music_vault;

SELECT user_id, email
FROM users
WHERE user_id IN (
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333',
    '22222222-2222-4222-8222-222222222222'
);

SELECT id, spotify_id, title, artist_name
FROM songs
WHERE spotify_id LIKE 'demo-%'
ORDER BY id;
```

Confirm the original demo user and four seeded songs exist. The 222... user must not exist for the negative test. If the isolated 333... test user is absent and its email is unused, create it:

```sql
INSERT INTO users (user_id, email, spotify_id)
VALUES (
    '33333333-3333-4333-8333-333333333333',
    'allison-sprint6-test@example.com',
    NULL
);
```

Open a separate PowerShell testing terminal:

```powershell
$baseUrl = "http://localhost:5000/api/preferences"
$userId = "33333333-3333-4333-8333-333333333333"
$demoUserId = "11111111-1111-4111-8111-111111111111"

function Send-Preference {
    param([hashtable]$Body)
    $Body | ConvertTo-Json -Compress |
        curl.exe -sS -i -X POST "$baseUrl" `
            -H "Content-Type: application/json" `
            --data-binary "@-"
}

curl.exe -i "$baseUrl/$userId"
```

If the intended two preferences are already present, do not create them again. For any missing one, use its corresponding POST below:

```powershell
Send-Preference @{
    userId = $userId
    songId = "demo-candidate-001"
    title = "Another Rock Song"
    artist = "Example Artist"
    genre = "rock"
}
Send-Preference @{
    userId = $userId
    songId = "demo-candidate-002"
    title = "Rock Discovery"
    artist = "Another Artist"
}
```

Expected 201 per new association. Repeated existing associations return 409. Retrieve again to confirm exactly the intended two preferences. If other selections exist, review and remove only the identified isolated test-user associations via the API or use a clean isolated fixture. Never remove the original demo user's seed preference.

## 4. Live demonstration sequence

Adjust this compact sequence to the team's actual allotted time.

| Step | Action | Expected visible result |
| --- | --- | --- |
| 1 | Open Select Songs as isolated test user | Your Picks: 2 — Another Rock Song and Rock Discovery |
| 2 | Open Developer Tools > Network; enable Disable Cache; refresh | GET `/api/preferences/333...` returns 200 and both picks remain visible |
| 3 | Click Get Recommendations | Test Rock Song, Example Artist, 75% match |
| 4 | Show recommendation request in Network | GET `/api/recommendations/333...` returns 200 with cache disabled; 304 is valid with cache enabled |
| 5 | Execute nonexistent-user request below | HTTP 404, User not found. |
| 6 | Show prepared SQL integrity evidence | Zero invalid associations; original fixture preserved |

Narration:

> I inherited the UC3 preference workflow. Testing exposed an incorrect HTTP 500 response for a nonexistent user. I added a parameterized MySQL user-existence check before insertion and two regression tests. The same request now returns the documented HTTP 404. These two saved songs are retrieved from MySQL through the actual backend, and the recommendation service returns Test Rock Song with a 75% match. The full backend run passed 302 tests with zero failures and one TODO. Live Spotify search remains a separate unverified dependency, so the demonstration uses the real seeded catalog.

### Negative validation request

```powershell
Send-Preference @{
    userId = "22222222-2222-4222-8222-222222222222"
    songId = "demo-candidate-003"
    title = "Unrelated Song"
    artist = "Different Artist"
    genre = "jazz"
}
```

Expected HTTP 404:

```json
{"success":false,"message":"User not found."}
```

### SQL evidence

```sql
SELECT usp.id AS preference_id, u.email,
       s.spotify_id, s.title
FROM user_song_preferences usp
JOIN users u ON u.user_id = usp.user_id
JOIN songs s ON s.id = usp.song_id
WHERE usp.user_id IN (
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333'
)
ORDER BY usp.user_id, usp.id;

SELECT COUNT(*) AS invalid_user_preferences
FROM user_song_preferences
WHERE user_id = '22222222-2222-4222-8222-222222222222';
```

Expected: demo user retains Test Rock Song, isolated user retains Another Rock Song and Rock Discovery, invalid-user count is zero.

### API fallback if browser rendering fails

```powershell
curl.exe -i "$baseUrl/$userId"
curl.exe -i "http://localhost:5000/api/recommendations/$userId"
curl.exe -i "http://localhost:5000/api/recommendations/$demoUserId"
```

Expected HTTP 200; isolated user receives Test Rock Song score 75; original user receives Another Rock Song score 75 and Rock Discovery score 30. Disclose any browser failure instead of presenting API evidence as successful browser rendering.

## 5. Regression rehearsal

From `backend`, against the isolated local database after checking fixture cleanup:

```powershell
npm test -- --runInBand --runTestsByPath tests/preferences.test.js
npm test -- --runInBand --runTestsByPath tests/preferences.test.js src/tests/preferenceModel.test.js
npm test -- --runInBand
```

December 10 reference results: 11/11 Preference API tests, 14/14 combined preference tests, full backend 40/40 suites, 302 passed, 1 TODO, zero failed. Record the actual current run rather than assuming identical counts after teammate changes.

## 6. Troubleshooting

| Symptom | Action |
| --- | --- |
| curl error 3 / no host | Reinitialize PowerShell variables or use the full URL. |
| MySQL stopped / system error 5 | Use administrator PowerShell to start the actual service; do not recreate the schema. |
| GET returns HTTP 500 | Inspect backend terminal and verify application database credentials. |
| Browser calls port 5001 | Check VITE_API_BASE_URL and restart Vite. |
| Your Picks empty | Check active user ID, fixture and GET response. |
| HTTP 304 in Network | Normal cache revalidation; enable Disable Cache for fresh HTTP 200 evidence. |
| Missing album art | Expected for synthetic fixture without artwork. |
| Spotify search unavailable | Use seeded catalog; disclose fresh selection is unverified. |

## 7. Restore and submit

Restore the original demo-user configuration if the group needs it. Verify the demo user's original preference remains unchanged. Keep the isolated fixture if required for rehearsal. Do not change shared fixtures without agreement.

Before review, inspect the branch diff, ensure no `.env` or `.history` files are staged, attach evidence to Jira, and obtain peer review per syllabus. Perform the explicit cache-disabled browser refresh and complete demonstration rehearsal before the final presentation if not already captured. This runbook provides a procedure, not evidence that every rehearsal step has already been executed.
