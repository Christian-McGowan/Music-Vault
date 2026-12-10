# Music Vault

Music Vault is a music discovery application developed for **CPSC 491-05 — Fall 2026** at California State University, Fullerton. It uses Spotify track metadata and locally stored song preferences to generate ranked music recommendations, display recommendation insights, and export results as CSV files.

The project was originally developed by Group 8 and transferred to Group 1 during Sprint 6. The current team is responsible for validating the inherited implementation, resolving release-blocking defects, and preparing the final demonstration.

## Features

- **Spotify song search:** Search for tracks and retrieve normalized song metadata using the Spotify Web API.
- **Song preferences:** Select songs and store user preferences in MySQL.
- **Recommendations:** Rank candidate songs from the local catalog using artist, genre, and duration similarity.
- **Results and insights:** Display ranked recommendations, sorting and filtering controls, and aggregate analytics.
- **CSV export:** Download the generated recommendation results for use in spreadsheet applications.

These describe the implemented feature areas, not a guarantee that every workflow has passed release acceptance testing. The local recommendation and CSV APIs have been verified with the demonstration fixture; live Spotify access and full browser workflows require separate verification.

## Technology stack

| Layer | Technology |
| --- | --- |
| Frontend | React, Vite, React Router, Recharts |
| Backend | Node.js, Express |
| Database | MySQL 8.0, mysql2 |
| External API | Spotify Web API (client credentials) |
| Testing | Jest, Supertest, Vitest, React Testing Library |
| Continuous integration | GitHub Actions |

## Architecture

```mermaid
flowchart LR
    Browser[Browser] --> UI[React / Vite]
    UI -->|HTTP API| API[Express]
    API --> DB[(MySQL)]
    API --> Spotify[Spotify Web API]
    API --> Engine[Recommendation service]
    Engine --> CSV[CSV service]
    Engine --> Analytics[Analytics service]
    CSV --> API
    Analytics --> API
```

The recommendation service uses the saved preferences and locally stored candidate catalog. CSV export and analytics derive from the same recommendation-generation logic. They do not require Spotify access when using the seeded local catalog.

## Repository structure

```text
Music-Vault/
├── .github/workflows/ci.yml   # CI workflow
├── backend/
│   ├── config/              # MySQL connection configuration
│   ├── database/            # Schema and demonstration fixtures
│   ├── src/                 # Express routes, models, services and tests
│   ├── tests/               # Backend automated tests
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── public/
│   ├── src/                 # React pages, components, API clients and tests
│   ├── .env.example
│   └── package.json
├── docs/                    # API contracts and project documentation
├── accessibility/           # Accessibility assessment materials
└── README.md
```

## Local development setup

The following commands are written for Linux or Ubuntu on Windows Subsystem for Linux (WSL). On Windows, open the repository through the VS Code WSL extension and run the commands in a WSL terminal. Keep the repository in the Linux home directory rather than under `/mnt/c`.

### 1. Prerequisites

- Git and a terminal
- Node.js **24.15.0 or newer in the 24.x release line** (24.23.0 was used for local verification)
- npm, installed with Node.js
- MySQL Server 8.0 and MySQL client
- Authorized Spotify API credentials for live search only

Use [NVM](https://github.com/nvm-sh/nvm) to manage Node.js versions. With NVM installed:

```bash
nvm install 24
nvm use 24
node -v
npm -v
```

### 2. Clone the repository and install dependencies

```bash
cd ~
git clone https://github.com/Christian-McGowan/Music-Vault.git
cd Music-Vault
code .
```

If the repository is already cloned, use the existing directory instead. Install dependencies with the committed lockfiles:

```bash
cd ~/Music-Vault/backend
npm ci

cd ~/Music-Vault/frontend
npm ci
```

Do not use `npm audit fix --force` as part of routine setup. Review dependency advisories and make dependency upgrades through a separate, tested pull request.

### 3. Start MySQL and create an isolated local database

If MySQL is not installed on Ubuntu/WSL:

```bash
sudo apt update
sudo apt install -y mysql-server mysql-client
```

Start the service and verify connectivity:

```bash
sudo service mysql start
sudo mysql -e 'SELECT VERSION();'
sudo mysql
```

In the MySQL console, create a dedicated development database and account. Skip account creation if you already have a working dedicated account; use your existing database name and username throughout the remaining instructions.

```sql
CREATE DATABASE IF NOT EXISTS music_vault_dev
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE USER 'musicvault_dev'@'localhost'
  IDENTIFIED WITH caching_sha2_password BY RANDOM PASSWORD;

GRANT ALL PRIVILEGES ON music_vault_dev.*
  TO 'musicvault_dev'@'localhost';

SHOW GRANTS FOR 'musicvault_dev'@'localhost';
EXIT;
```

Save the generated password securely; do not commit it or share it in screenshots. If selecting a password manually under MySQL's MEDIUM policy, it must meet the configured minimum length and include uppercase, lowercase, numeric, and special characters. Do not disable password validation to make setup easier.

Verify TCP authentication before configuring the application:

```bash
mysql --no-defaults --protocol=TCP -h 127.0.0.1 -P 3306 \
  -u musicvault_dev -p music_vault_dev \
  -e 'SELECT DATABASE(), CURRENT_USER();'
```

### 4. Initialize the schema and demonstration data

From the repository root:

```bash
cd ~/Music-Vault
mysql --no-defaults --protocol=TCP -h 127.0.0.1 \
  -u musicvault_dev -p music_vault_dev < backend/database/schema.sql

mysql --no-defaults --protocol=TCP -h 127.0.0.1 \
  -u musicvault_dev -p music_vault_dev -e 'SHOW TABLES;'
```

The schema creates `users`, `songs`, and `user_song_preferences`.

For the reproducible recommendation demo, run the following **once on a fresh database with empty tables**. The seed is not idempotent.

```bash
mysql --no-defaults --protocol=TCP -h 127.0.0.1 \
  -u musicvault_dev -p music_vault_dev \
  < backend/database/seed-recommendation-demo.sql

mysql --no-defaults --protocol=TCP -h 127.0.0.1 \
  -u musicvault_dev -p music_vault_dev \
  -e 'SELECT COUNT(*) AS users FROM users;
      SELECT COUNT(*) AS songs FROM songs;
      SELECT COUNT(*) AS preferences FROM user_song_preferences;'
```

Expected counts: **1 user, 4 songs, 1 preference**. The seed uses synthetic tracks; it does not import a real Spotify catalog. The separate `seed-sprint4-benchmark.sql` fixture is intended for benchmarking, not this baseline demonstration.

### 5. Configure environment variables

From the repository root, copy the templates if the files do not already exist:

```bash
cp -n backend/.env.example backend/.env
cp -n frontend/.env.example frontend/.env

git check-ignore backend/.env frontend/.env
git ls-files -- backend/.env frontend/.env
```

Both local `.env` files must be ignored; the second command should return no tracked files. Stop and resolve any tracking or ignore problems before adding credentials. Do not commit passwords, API secrets, tokens, or editor-history copies of environment files.

**`backend/.env`**

```dotenv
FRONT_END_URL=http://localhost:3000
PORT=5001

SPOTIFY_CLIENT_ID=
SPOTIFY_CLIENT_SECRET=
SPOTIFY_REDIRECT_URI=http://127.0.0.1:5001/auth/spotify/callback

DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=musicvault_dev
DB_PASSWORD="REPLACE_WITH_YOUR_LOCAL_PASSWORD"
DB_NAME=music_vault_dev
```

Replace the password placeholder and adjust the database name and user to match your local account. Ensure any special characters are represented correctly in dotenv syntax. Keep Spotify secrets in the backend only. Supply authorized credentials for live search; the seeded recommendation and CSV workflows can run without them. The redirect URI is a template setting, not evidence of completed OAuth account linking.

**`frontend/.env`**

```dotenv
VITE_API_BASE_URL=http://localhost:5001
VITE_USE_MOCK_RECOMMENDATIONS=false
VITE_DEV_USER_ID=11111111-1111-4111-8111-111111111111
```

The UUID belongs to the synthetic seed user. It is not a production authentication mechanism. Disable mock recommendations for integration testing and demonstrations. Vite environment variables are public to the browser; never place credentials in them.

Some inherited templates use backend port 5000. These instructions deliberately standardize on **5001** for both the Express server and frontend API URL.

### 6. Run the application

Start MySQL if it is not already running. In VS Code, use separate WSL terminals for the backend and frontend.

**Terminal 1 — Backend**

```bash
cd ~/Music-Vault/backend
nvm use 24
npm run dev
```

**Terminal 2 — Frontend**

```bash
cd ~/Music-Vault/frontend
nvm use 24
npm run dev -- --host 127.0.0.1 --strictPort
```

| Service | Address |
| --- | --- |
| Frontend | http://localhost:3000 |
| Recommendations | http://localhost:3000/recommendations |
| Song selection | http://localhost:3000/songs |
| Backend API | http://localhost:5001 |
| Health check | http://localhost:5001/api/health |
| MySQL | 127.0.0.1:3306 |

Open the frontend in your browser. Keep both terminals running. Restart the relevant server after changing its `.env` file.

## Verify the recommendation and CSV workflow

Run the following in a third terminal with both services available:

```bash
DEMO_USER=11111111-1111-4111-8111-111111111111
API=http://localhost:5001/api

curl -fsS "$API/health"
curl -fsS "$API/recommendations/$DEMO_USER" | python3 -m json.tool
curl -fsS -D /tmp/musicvault-csv-headers.txt \
  "$API/recommendations/$DEMO_USER/export" \
  -o /tmp/musicvault-recommendations.csv
cat /tmp/musicvault-csv-headers.txt
cat /tmp/musicvault-recommendations.csv
curl -fsS "$API/recommendations/$DEMO_USER/analytics" | python3 -m json.tool
```

With the original four-song seed and unchanged preferences, the expected ranked results are:

| Rank | Song | Similarity score |
| --- | --- | ---: |
| 1 | Another Rock Song | 75 |
| 2 | Rock Discovery | 30 |

`Test Rock Song` is excluded as an existing preference; `Unrelated Song` is excluded because it has zero similarity. The local recommendation response and CSV were verified against these values during Sprint 6 setup.

The CSV endpoint returns HTTP 200, `text/csv; charset=utf-8`, and the attachment filename `musicvault-recommendations.csv`. Its eight columns are:

```csv
title,artist,genre,album,duration_ms,similarity_score,spotify_id,spotify_url
```

For browser acceptance testing, open `/recommendations`, confirm both seeded results, click **Download CSV**, and open the downloaded file. Compare its rows, IDs, scores, and ranking with the API response. Use the default genre filter and descending similarity sort, and keep preferences and catalog data unchanged during comparison. The inherited export route regenerates the full recommendation set rather than exporting the current filtered UI view.

## API reference

All paths below are relative to `http://localhost:5001`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/health` | API availability |
| GET | `/api/spotify/search?q=...` | Search Spotify tracks |
| GET | `/api/spotify/tracks/:id` | Retrieve a Spotify track |
| POST | `/api/preferences` | Create a song preference |
| GET | `/api/preferences/:userId` | Retrieve saved preferences |
| DELETE | `/api/preferences/:id` | Delete a preference by ID |
| GET | `/api/recommendations/:userId` | Generate ranked recommendations |
| GET | `/api/recommendations/:userId/export` | Download recommendation CSV |
| GET | `/api/recommendations/:userId/analytics` | Retrieve aggregate recommendation insights |

See [preference API contract](docs/preference-api-contract.md), [candidate song contract](docs/candidate-song-contract.md), [CSV schema](docs/recommendation-csv-schema.md), and [analytics schema](docs/recommendation-analytics-schema.md) for payload details.

## Testing and continuous integration

### Backend tests

The Jest/Supertest suite includes database-backed integration tests. Use a **separate test database and account**, not the seeded demo database or any shared or production database. Initialize that test database with `backend/database/schema.sql` and leave it unseeded unless a specific test requires a fixture.

The CI workflow uses an isolated `musicvault_test` database. For local execution, supply the test connection variables to the process explicitly so they take precedence over the development `.env` file:

```bash
cd ~/Music-Vault/backend
nvm use 24
read -rsp 'Test database password: ' TEST_DB_PASSWORD; echo
DB_HOST=127.0.0.1 DB_PORT=3306 \
DB_USER=musicvault_test DB_NAME=musicvault_test \
DB_PASSWORD="$TEST_DB_PASSWORD" npm run test:ci
unset TEST_DB_PASSWORD
```

This command assumes a dedicated `musicvault_test` user and database have already been created and granted access using the same procedure as the development setup. Review test fixtures and cleanup behavior before running integration tests.

### Frontend tests and build

```bash
cd ~/Music-Vault/frontend
nvm use 24
npm test
npm run lint
npm run build
```

### GitHub Actions

The [MusicVault CI workflow](.github/workflows/ci.yml) runs on pushes and pull requests targeting `main`:

| Check | Responsibility |
| --- | --- |
| Backend Build and Test | Install dependencies, initialize an isolated MySQL service, execute Jest tests |
| Frontend Build | Install dependencies, build frontend, upload build artifact |
| Generate Build Information | Record commit, branch and build number; upload metadata artifact |

The inherited frontend build job does not run Vitest in the inspected workflow; run frontend tests locally and review the current workflow before claiming CI enforces them.

## Contribution workflow

1. Pull the latest `main` branch and create a focused feature, fix, test, or documentation branch.
2. Link implementation work to its assigned Jira issue, where applicable.
3. Make changes, run relevant tests, and review the diff for unintended files or credentials.
4. Push the branch and open a pull request targeting `main`.
5. Obtain at least one teammate approval and satisfy required CI checks and branch rules before merging.

Do not bypass branch protection or merge unreviewed changes. Keep generated build output, local configuration, and temporary evidence files out of commits.

Project board: [Music Vault Jira](https://cpsc-491-project.atlassian.net/jira/software/projects/SCRUM/boards/1).

## Troubleshooting

| Problem | Resolution |
| --- | --- |
| `EBADENGINE` warnings | Use `nvm use 24` and reinstall dependencies with `npm ci`. |
| MySQL `ERROR 1819` | Choose a password meeting the current policy or use MySQL's random password generation. |
| MySQL `ERROR 1045` | Check the account, password, host and database instance; verify TCP login with `mysql --no-defaults`. |
| MySQL connection refused | Start MySQL with `sudo service mysql start`. |
| Missing database tables | Import `backend/database/schema.sql` into the selected local database. |
| Duplicate seed records | Do not rerun the non-idempotent seed on a populated database. |
| Browser cannot reach the API | Verify backend port 5001, frontend API base URL, and frontend port 3000. |
| Mock or empty recommendations | Disable mock mode and verify the seed user, saved preference, and candidate catalog. |
| Spotify search fails | Verify authorized credentials and network connectivity; the seeded demo is independent of live search. |
| CSV and visible cards differ | Reset filters and sorting, verify the same user and unchanged catalog, and remember the export covers the full generated set. |

## Project scope and team

**Original development:** Group 8. **Sprint 6 maintenance and final demonstration:** Group 1.

| Current team member | Final demonstration responsibility |
| --- | --- |
| Konner Rigby | UC3 — Spotify search |
| Allison Yu | UC3 — Song selection and preference persistence |
| Matthew Choi | UC4 — Recommendation generation and scoring |
| Emmanuel De Guzman | UC5 — Recommendation results display |
| Christian McGowan | UC6 — Recommendation CSV export |

The Sprint 6 demonstration focuses on the inherited UC3–UC6 workflow. Account creation and Spotify account linking are not part of the committed demonstration, and the development UUID should not be treated as user authentication. Do not expose this local development configuration publicly as a production service.

