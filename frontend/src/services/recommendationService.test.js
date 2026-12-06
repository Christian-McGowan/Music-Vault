import { beforeEach, describe, expect, test, vi } from "vitest";
import { getRecommendations } from "./recommendationService";
import { apiRequest } from "./api";

vi.mock("./api", () => ({
  apiRequest: vi.fn(),
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";

const firstRecommendation = {
  song: {
    spotifyId: "demo-candidate-001",
    title: "Another Rock Song",
    artistName: "Example Artist",
    genres: ["rock"],
    albumName: null,
    albumImageUrl: null,
    durationMs: 205000,
    spotifyUrl: null,
  },
  score: 75,
};

const secondRecommendation = {
  song: {
    spotifyId: "demo-candidate-002",
    title: "Rock Discovery",
    artistName: "Another Artist",
    genres: ["rock"],
    durationMs: 250000,
  },
  score: 30,
};

describe("SCRUM-229 - Recommendation Service Integration", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  test("accepts the nested backend recommendation response", async () => {
    apiRequest.mockResolvedValue({
      success: true,
      recommendations: [firstRecommendation],
    });

    const results = await getRecommendations(USER_ID);

    expect(apiRequest).toHaveBeenCalledWith(
      `/api/recommendations/${USER_ID}`
    );

    expect(results).toHaveLength(1);

    expect(results[0]).toMatchObject({
      id: "demo-candidate-001",
      title: "Another Rock Song",
      artist: "Example Artist",
      score: 75,
    });
  });

  test("preserves backend scores without percentage multiplication", async () => {
    apiRequest.mockResolvedValue({
      success: true,
      recommendations: [
        firstRecommendation,
        secondRecommendation,
      ],
    });

    const results = await getRecommendations(USER_ID);

    expect(results.map((item) => item.score)).toEqual([75, 30]);
  });

  test("preserves backend recommendation ranking order", async () => {
    apiRequest.mockResolvedValue({
      success: true,
      recommendations: [
        firstRecommendation,
        secondRecommendation,
      ],
    });

    const results = await getRecommendations(USER_ID);

    expect(results.map((item) => item.id)).toEqual([
      "demo-candidate-001",
      "demo-candidate-002",
    ]);
  });

  test("normalizes song metadata and missing optional fields", async () => {
    apiRequest.mockResolvedValue({
      success: true,
      recommendations: [firstRecommendation],
    });

    const results = await getRecommendations(USER_ID);

    expect(results[0]).toEqual({
      id: "demo-candidate-001",
      title: "Another Rock Song",
      artist: "Example Artist",
      genre: "rock",
      popularity: null,
      score: 75,
      albumName: null,
      albumImageUrl: null,
      durationMs: 205000,
      spotifyUrl: null,
    });
  });

  test("preserves valid similarity score boundaries", async () => {
    apiRequest.mockResolvedValue({
      success: true,
      recommendations: [
        { ...firstRecommendation, score: 0 },
        { ...secondRecommendation, score: 100 },
      ],
    });

    const results = await getRecommendations(USER_ID);

    expect(results.map((item) => item.score)).toEqual([0, 100]);
  });

  test("normalizes invalid similarity scores to null", async () => {
    const invalidScores = [-1, 101, NaN, Infinity, "75", null];

    apiRequest.mockResolvedValue({
      success: true,
      recommendations: invalidScores.map((score) => ({
        ...firstRecommendation,
        score,
      })),
    });

    const results = await getRecommendations(USER_ID);

    expect(results.map((item) => item.score)).toEqual(
      invalidScores.map(() => null)
    );
  });

  test("rejects malformed recommendation responses", async () => {
    apiRequest.mockResolvedValue({
      success: true,
      recommendations: null,
    });

    await expect(getRecommendations(USER_ID)).rejects.toThrow(
      "Invalid recommendation API response."
    );
  });

  test("returns an empty array when no recommendations exist", async () => {
    apiRequest.mockResolvedValue({
      success: true,
      recommendations: [],
    });

    const results = await getRecommendations(USER_ID);

    expect(results).toEqual([]);
  });
});
