const express = require("express");
const request = require("supertest");

jest.mock("../src/models/preferenceModel", () => ({
    preferenceUserExists: jest.fn(),
    createPreference: jest.fn(),
    getPreferencesByUser: jest.fn(),
    deletePreferenceById: jest.fn(),
}));

jest.mock("../src/models/songModel", () => ({
    getSongBySpotifyId: jest.fn(),
}));

jest.mock("../src/services/spotifyService", () => ({
    getTrackById: jest.fn(),
}));

jest.mock(
    "../src/services/spotifyCatalogPersistence",
    () => ({
        isSpotifyTrackId: (value) =>
            typeof value === "string" &&
            /^[A-Za-z0-9]{22}$/.test(value),
        persistSpotifyTracks: jest.fn(),
    })
);

const {
    preferenceUserExists,
    createPreference,
} = require("../src/models/preferenceModel");

const {
    getSongBySpotifyId,
} = require("../src/models/songModel");

const {
    getTrackById,
} = require("../src/services/spotifyService");

const {
    persistSpotifyTracks,
} = require("../src/services/spotifyCatalogPersistence");

const preferenceRoutes =
    require("../src/routes/preferenceRoutes");

const app = express();

app.use(express.json());
app.use("/api/preferences", preferenceRoutes);

const userId =
    "11111111-1111-4111-8111-111111111111";

const spotifyId = "0123456789ABCDEFGHIJKL";

const payload = {
    userId,
    songId: spotifyId,
    title: "Demo Track",
    artist: "Demo Artist",
};

const spotifyTrack = {
    spotifyId,
    title: "Demo Track",
    artistName: "Demo Artist",
    genres: [],
    durationMs: 210000,
};

describe("Spotify preference persistence integration", () => {
    beforeEach(() => {
        jest.resetAllMocks();

        preferenceUserExists.mockResolvedValue(true);
        createPreference.mockResolvedValue(42);
        persistSpotifyTracks.mockResolvedValue(1);
    });

    test("reuses existing catalog songs without calling Spotify", async () => {
        getSongBySpotifyId.mockResolvedValue({ id: 10 });

        const response = await request(app)
            .post("/api/preferences")
            .send(payload);

        expect(response.status).toBe(201);
        expect(preferenceUserExists)
            .toHaveBeenCalledWith(userId);

        expect(createPreference)
            .toHaveBeenCalledWith(userId, 10);

        expect(getTrackById).not.toHaveBeenCalled();
        expect(persistSpotifyTracks).not.toHaveBeenCalled();
    });

    test("retrieves and persists a previously unknown Spotify song", async () => {
        getSongBySpotifyId
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: 20 });

        getTrackById.mockResolvedValue(spotifyTrack);

        const response = await request(app)
            .post("/api/preferences")
            .send(payload);

        expect(response.status).toBe(201);

        expect(getTrackById)
            .toHaveBeenCalledWith(spotifyId);

        expect(persistSpotifyTracks)
            .toHaveBeenCalledWith([spotifyTrack]);

        expect(createPreference)
            .toHaveBeenCalledWith(userId, 20);

        expect(response.body.preference.id).toBe(42);
    });

    test("rejects nonexistent users before importing songs", async () => {
        getSongBySpotifyId.mockResolvedValue(null);
        preferenceUserExists.mockResolvedValue(false);

        const response = await request(app)
            .post("/api/preferences")
            .send(payload);

        expect(response.status).toBe(404);
        expect(response.body.message).toBe("User not found.");

        expect(getTrackById).not.toHaveBeenCalled();
        expect(persistSpotifyTracks).not.toHaveBeenCalled();
        expect(createPreference).not.toHaveBeenCalled();
    });

    test("does not save a preference when Spotify is unavailable", async () => {
        getSongBySpotifyId.mockResolvedValue(null);

        getTrackById.mockRejectedValue(
            new Error("Spotify unavailable")
        );

        const response = await request(app)
            .post("/api/preferences")
            .send(payload);

        expect(response.status).toBe(502);
        expect(persistSpotifyTracks).not.toHaveBeenCalled();
        expect(createPreference).not.toHaveBeenCalled();
    });

    test("returns 404 when Spotify cannot find the track", async () => {
        getSongBySpotifyId.mockResolvedValue(null);

        getTrackById.mockRejectedValue(
            new Error(
                "Spotify API request failed (404): Not found"
            )
        );

        const response = await request(app)
            .post("/api/preferences")
            .send(payload);

        expect(response.status).toBe(404);
        expect(response.body.message).toBe("Song not found.");

        expect(persistSpotifyTracks).not.toHaveBeenCalled();
        expect(createPreference).not.toHaveBeenCalled();
    });
});
