import { beforeEach, describe, expect, test, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import Recommendations from "./Recommendations";
import { getRecommendations } from "../../services/recommendationService";
import { getRecommendationAnalytics } from "../../services/analyticsApi";
import { downloadRecommendationCsv } from "../../services/recommendationCsvApi";

vi.mock("../../services/recommendationService", () => ({
  getRecommendations: vi.fn(),
}));

vi.mock("../../services/analyticsApi", () => ({
  getRecommendationAnalytics: vi.fn(),
}));

vi.mock("../../services/recommendationCsvApi", () => ({
  downloadRecommendationCsv: vi.fn(),
}));

describe("SCRUM-221 - Recommendation CSV Export Scope", () => {
  const userId = "11111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    vi.resetAllMocks();

    getRecommendations.mockResolvedValue([
      {
        id: "demo-candidate-001",
        title: "Another Rock Song",
        artist: "Example Artist",
        genre: "rock",
        score: 75,
        popularity: null,
      },
      {
        id: "demo-candidate-002",
        title: "Rock Discovery",
        artist: "Another Artist",
        genre: "rock",
        score: 30,
        popularity: null,
      },
    ]);

    getRecommendationAnalytics.mockResolvedValue(null);
    downloadRecommendationCsv.mockResolvedValue(undefined);
  });

  function renderPage() {
    return render(
      <MemoryRouter>
        <Recommendations />
      </MemoryRouter>
    );
  }

  test("explains the full-dataset CSV export contract", async () => {
    renderPage();

    const button = await screen.findByRole("button", {
      name: "Download CSV",
    });

    expect(button).toHaveAccessibleDescription(
      /Showing 2 of 2 recommendations/
    );

    expect(button).toHaveAccessibleDescription(
      /CSV exports all recommendations in highest-match order/
    );

    expect(button).toHaveAccessibleDescription(
      /regardless of filters or sorting/
    );

    expect(button).toHaveAccessibleDescription(
      /Results are generated again when you download/
    );
  });

  test("preserves the full export contract when sorting changes", async () => {
    const user = userEvent.setup();
    renderPage();

    const button = await screen.findByRole("button", {
      name: "Download CSV",
    });

    await user.selectOptions(
      screen.getByLabelText("Sort by"),
      "score-asc"
    );

    const lowerScore = screen.getByText("Rock Discovery");
    const higherScore = screen.getByText("Another Rock Song");

    expect(
      lowerScore.compareDocumentPosition(higherScore) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    expect(button).toHaveAccessibleDescription(
      /highest-match order/
    );

    await user.click(button);

    expect(downloadRecommendationCsv)
      .toHaveBeenCalledExactlyOnceWith(userId);
  });

  test("explains zero visible results while retaining the full export", async () => {
    const user = userEvent.setup();
    renderPage();

    const button = await screen.findByRole("button", {
      name: "Download CSV",
    });

    await user.selectOptions(
      screen.getByLabelText("Filter by genre"),
      "unknown"
    );

    expect(
      screen.getByText("No matching recommendations")
    ).toBeInTheDocument();

    expect(button).toHaveAccessibleDescription(
      /Showing 0 of 2 recommendations/
    );

    expect(button).toHaveAccessibleDescription(
      /regardless of filters or sorting/
    );

    expect(button).toBeEnabled();

    await user.click(button);

    expect(downloadRecommendationCsv)
      .toHaveBeenCalledExactlyOnceWith(userId);
  });
});
