#!/usr/bin/env python3
"""
SCRUM-221 / SCRUM-155 / SCRUM-218

Live HTTP integration verification for Music Vault.

Requires a running backend connected to a database initialized
with backend/database/seed-recommendation-demo.sql.

Uses only the Python standard library.
Does not insert, update, or delete database records.
"""

import argparse
import csv
import io
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen


DEMO_USER = "11111111-1111-4111-8111-111111111111"
EMPTY_USER = "22222222-2222-4222-8222-222222222222"

CSV_HEADERS = [
    "title",
    "artist",
    "genre",
    "album",
    "duration_ms",
    "similarity_score",
    "spotify_id",
    "spotify_url",
]


def check(condition, message):
    if not condition:
        raise AssertionError(message)

    print(f"[PASS] {message}")


def request(base_url, path):
    try:
        with urlopen(base_url + path, timeout=10) as response:
            return (
                response.status,
                response.headers,
                response.read().decode("utf-8"),
            )
    except HTTPError as error:
        return (
            error.code,
            error.headers,
            error.read().decode("utf-8"),
        )


def get_json(base_url, path):
    status, headers, body = request(base_url, path)

    check(status == 200, f"HTTP 200: {path}")

    check(
        headers.get_content_type() == "application/json",
        "JSON response media type is correct",
    )

    result = json.loads(body)
    check(result.get("success") is True, "JSON response successful")

    return result


def parse_csv(text):
    reader = csv.DictReader(io.StringIO(text, newline=""))
    rows = list(reader)

    check(
        reader.fieldnames == CSV_HEADERS,
        "All eight CSV headers match the schema",
    )

    check(
        all(None not in row and None not in row.values() for row in rows),
        "Every CSV record has exactly eight fields",
    )

    return rows


def expected_csv_row(result):
    song = result["song"]

    return {
        "title": song["title"],
        "artist": song["artistName"] or "",
        "genre": "; ".join(song["genres"] or []),
        "album": song["albumName"] or "",
        "duration_ms": str(song["durationMs"]),
        "similarity_score": str(result["score"]),
        "spotify_id": song["spotifyId"],
        "spotify_url": song["spotifyUrl"] or "",
    }


def run(base_url, browser_csv=None):
    prefix = f"/api/recommendations/{DEMO_USER}"

    print("\n=== Recommendation API ===")

    response = get_json(base_url, prefix)
    recommendations = response["recommendations"]

    check(
        len(recommendations) == 2,
        "Exactly two recommendations returned",
    )

    actual_rankings = [
        (result["song"]["spotifyId"], result["score"])
        for result in recommendations
    ]

    check(
        actual_rankings == [
            ("demo-candidate-001", 75),
            ("demo-candidate-002", 30),
        ],
        "Expected song identifiers and similarity ranking",
    )

    identifiers = {
        result["song"]["spotifyId"]
        for result in recommendations
    }

    check(
        "demo-preferred-001" not in identifiers,
        "Existing preference excluded",
    )

    check(
        "demo-candidate-003" not in identifiers,
        "Unrelated candidate excluded",
    )

    print("\n=== CSV Export API ===")

    status, headers, body = request(base_url, prefix + "/export")

    check(status == 200, "CSV endpoint returns HTTP 200")

    check(
        headers.get_content_type() == "text/csv",
        "CSV media type is text/csv",
    )

    check(
        headers.get_content_disposition() == "attachment",
        "CSV response is a downloadable attachment",
    )

    check(
        headers.get_filename() == "musicvault-recommendations.csv",
        "CSV filename matches the export contract",
    )

    rows = parse_csv(body)

    check(
        len(rows) == len(recommendations),
        "CSV and JSON recommendation counts agree",
    )

    for recommendation, row in zip(recommendations, rows):
        expected = expected_csv_row(recommendation)

        check(
            row == expected,
            f"All eight fields match: {row['title']}",
        )

    check(
        [int(row["similarity_score"]) for row in rows] == [75, 30],
        "CSV preserves backend ranking",
    )

    check(
        all(
            row["album"] == "" and row["spotify_url"] == ""
            for row in rows
        ),
        "Missing optional metadata exports as empty cells",
    )

    print("\n=== Analytics API ===")

    analytics = get_json(base_url, prefix + "/analytics")

    check(
        analytics["summary"] == {
            "totalRecommendations": 2,
            "uniqueArtists": 2,
            "uniqueGenres": 1,
        },
        "Analytics summary agrees with JSON and CSV records",
    )

    check(
        analytics["scoreStatistics"] == {
            "count": 2,
            "averageScore": 52.5,
            "minimumScore": 30,
            "maximumScore": 75,
        },
        "Analytics similarity statistics agree with CSV scores",
    )

    check(
        analytics["durationStatistics"] == {
            "count": 2,
            "averageDurationMs": 227500,
            "minimumDurationMs": 205000,
            "maximumDurationMs": 250000,
        },
        "Analytics duration statistics agree with CSV durations",
    )

    check(
        analytics["genreDistribution"] == {
            "songsWithGenres": 2,
            "songsWithoutGenres": 0,
            "genres": [
                {"genre": "rock", "count": 2, "percentage": 100}
            ],
        },
        "Genre analytics agree with exported song metadata",
    )

    artist_counts = {
        item["artistName"]: item["count"]
        for item in analytics["artistFrequency"]
    }

    check(
        artist_counts == {
            "Example Artist": 1,
            "Another Artist": 1,
        },
        "Artist frequency agrees with exported recommendations",
    )

    print("\n=== Empty Recommendation Contract ===")

    empty_path = f"/api/recommendations/{EMPTY_USER}"

    empty = get_json(base_url, empty_path)

    check(
        empty["recommendations"] == [],
        "User without preferences receives no recommendations",
    )

    status, headers, body = request(base_url, empty_path + "/export")

    check(status == 200, "Empty CSV export returns HTTP 200")

    check(
        headers.get_content_type() == "text/csv",
        "Empty export retains CSV media type",
    )

    check(
        parse_csv(body) == [],
        "Empty recommendation export contains headers only",
    )

    empty_analytics = get_json(
        base_url, empty_path + "/analytics"
    )

    check(
        empty_analytics["summary"]["totalRecommendations"] == 0,
        "Empty analytics recommendation count is zero",
    )

    check(
        empty_analytics["scoreStatistics"]["averageScore"] is None,
        "Empty analytics does not invent an average score",
    )

    print("\n=== Invalid User ID Contract ===")

    for suffix in ("", "/export", "/analytics"):
        status, headers, body = request(
            base_url,
            "/api/recommendations/invalid-user" + suffix,
        )

        check(
            status == 400,
            f"Invalid user ID rejected: {suffix or '/recommendations'}",
        )

        check(
            json.loads(body).get("success") is False,
            "Invalid request returns a structured failure",
        )

    if browser_csv is not None:
        print("\n=== Actual Browser Download ===")

        with Path(browser_csv).open(
            encoding="utf-8-sig", newline=""
        ) as handle:
            downloaded_rows = parse_csv(handle.read())

        check(
            downloaded_rows == rows,
            "Browser-downloaded CSV matches the live export API",
        )

    print("\n=== Final Verification ===")

    final_response = get_json(base_url, prefix)

    check(
        final_response == response,
        "Recommendation dataset remained stable during verification",
    )

    print("\nSUCCESS: Live CSV and analytics integration checks passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()

    parser.add_argument(
        "--base-url",
        default="http://127.0.0.1:5001",
    )

    parser.add_argument(
        "--csv-file",
        help="Optional path to an actual browser-downloaded CSV.",
    )

    args = parser.parse_args()

    run(args.base_url.rstrip("/"), args.csv_file)
