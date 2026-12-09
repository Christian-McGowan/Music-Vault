import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  act,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import Recommendations from "./Recommendations";
import { getRecommendations } from "../../services/recommendationService";
import { getRecommendationAnalytics } from "../../services/analyticsApi";

vi.mock("../../services/recommendationService", () => ({
  getRecommendations: vi.fn(),
}));

vi.mock("../../services/analyticsApi", () => ({
  getRecommendationAnalytics: vi.fn(),
}));

const testRecommendations = [
  {
    id: "rock-low",
    title: "Low Match Rock Song",
    artist: "Artist A",
    genre: "rock",
    score: 45,
  },
  {
    id: "jazz-high",
    title: "High Match Jazz Song",
    artist: "Artist B",
    genre: "jazz",
    score: 95,
  },
  {
    id: "rock-high",
    title: "High Match Rock Song",
    artist: "Artist C",
    genre: "rock",
    score: 75,
  },
];

function renderPage() {
  return render(
    <MemoryRouter>
      <Recommendations />
    </MemoryRouter>
  );
}

function getDisplayedTitles() {
  const grid = document.querySelector(".recommendations-grid");

  return within(grid)
    .getAllByRole("heading", { level: 2 })
    .map((heading) => heading.textContent);
}

function createDeferredRequest() {
  let resolve;
  let reject;

  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

describe("SCRUM-223 - Recommendation Rendering Regression", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    getRecommendationAnalytics.mockResolvedValue(null);
  });

  test("preserves correct sorting when a genre filter is active", async () => {
    const user = userEvent.setup();

    getRecommendations.mockResolvedValue(testRecommendations);

    renderPage();

    await screen.findByText("High Match Rock Song");

    const genreFilter = screen.getByRole("combobox", {
      name: "Filter by genre",
    });

    const sortControl = screen.getByRole("combobox", {
      name: "Sort by",
    });

    // Default descending similarity order.
    expect(getDisplayedTitles()).toEqual([
      "High Match Jazz Song",
      "High Match Rock Song",
      "Low Match Rock Song",
    ]);

    // Filter the results while retaining descending order.
    await user.selectOptions(genreFilter, "rock");

    expect(getDisplayedTitles()).toEqual([
      "High Match Rock Song",
      "Low Match Rock Song",
    ]);

    // Change the sorting order while the filter remains active.
    await user.selectOptions(sortControl, "score-asc");

    expect(getDisplayedTitles()).toEqual([
      "Low Match Rock Song",
      "High Match Rock Song",
    ]);

    expect(
      screen.queryByText("High Match Jazz Song")
    ).not.toBeInTheDocument();

    // Removing the filter must preserve the selected sort order.
    await user.selectOptions(genreFilter, "all");

    expect(getDisplayedTitles()).toEqual([
      "Low Match Rock Song",
      "High Match Rock Song",
      "High Match Jazz Song",
    ]);

    expect(sortControl).toHaveValue("score-asc");
    expect(genreFilter).toHaveValue("all");
  });

  test("removes loading skeletons after an empty response", async () => {
    const request = createDeferredRequest();

    getRecommendations.mockReturnValue(request.promise);

    const { container } = renderPage();

    const page = container.querySelector(".recommendations-page");

    // Verify the loading state before the API request resolves.
    expect(
      container.querySelectorAll(".recommendation-card-skeleton")
    ).toHaveLength(3);

    expect(
      screen.getByText("Loading recommendations...")
    ).toBeInTheDocument();

    expect(page).toHaveAttribute("aria-busy", "true");

    // Simulate a successful request with no recommendations.
    await act(async () => {
      request.resolve([]);
      await request.promise;
    });

    expect(
      await screen.findByText("No recommendations found")
    ).toBeInTheDocument();

    expect(
      screen.getByRole("link", {
        name: "Choose Songs",
      })
    ).toHaveAttribute("href", "/songs");

    // Loading placeholders must not remain in the empty state.
    expect(
      container.querySelectorAll(".recommendation-card-skeleton")
    ).toHaveLength(0);

    expect(
      screen.queryByText("Loading recommendations...")
    ).not.toBeInTheDocument();

    expect(
      container.querySelectorAll(".recommendation-card")
    ).toHaveLength(0);

    expect(page).toHaveAttribute("aria-busy", "false");
  });

  test("removes loading skeletons after a failed response", async () => {
    const request = createDeferredRequest();

    getRecommendations.mockReturnValue(request.promise);

    const { container } = renderPage();

    const page = container.querySelector(".recommendations-page");

    // Verify the initial loading state.
    expect(
      container.querySelectorAll(".recommendation-card-skeleton")
    ).toHaveLength(3);

    expect(
      screen.getByText("Loading recommendations...")
    ).toBeInTheDocument();

    expect(page).toHaveAttribute("aria-busy", "true");

    // Simulate a backend connection failure.
    await act(async () => {
      request.reject(new Error("Failed to fetch"));
    });

    expect(
      await screen.findByText("Something went wrong")
    ).toBeInTheDocument();

    expect(
      screen.getByText(
        /Could not connect to the Music Vault backend/i
      )
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: "Try Again",
      })
    ).toBeInTheDocument();

    // Loading placeholders must not remain in the error state.
    expect(
      container.querySelectorAll(".recommendation-card-skeleton")
    ).toHaveLength(0);

    expect(
      screen.queryByText("Loading recommendations...")
    ).not.toBeInTheDocument();

    expect(
      container.querySelectorAll(".recommendation-card")
    ).toHaveLength(0);

    expect(page).toHaveAttribute("aria-busy", "false");
  });
});
