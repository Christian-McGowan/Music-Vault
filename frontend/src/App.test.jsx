import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  act,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";

import App from "./App";
import { ThemeProvider } from "./context/ThemeContext";

import { testBackendConnection } from "./services/api";
import { getPreferences } from "./services/preferenceApi";
import { getRecommendations } from "./services/recommendationService";
import { getRecommendationAnalytics } from "./services/analyticsApi";

vi.mock("./services/api", async (importOriginal) => {
  const actual = await importOriginal();

  return {
    ...actual,
    testBackendConnection: vi.fn(),
  };
});

vi.mock("./services/preferenceApi", () => ({
  getPreferences: vi.fn(),
  savePreference: vi.fn(),
  deletePreference: vi.fn(),
}));

vi.mock("./services/recommendationService", () => ({
  getRecommendations: vi.fn(),
}));

vi.mock("./services/analyticsApi", () => ({
  getRecommendationAnalytics: vi.fn(),
}));

const testRecommendation = {
  id: "demo-candidate-001",
  title: "Another Rock Song",
  artist: "Example Artist",
  genre: "rock",
  score: 75,
  durationMs: 205000,
};

const DASHBOARD_TIMEOUT = 5000;

function LocationProbe() {
  const location = useLocation();

  return (
    <span data-testid="current-route">
      {location.pathname}
    </span>
  );
}

function renderApp(path = "/songs") {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <LocationProbe />
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe("SCRUM-223 - Application Navigation Regression", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    testBackendConnection.mockResolvedValue(undefined);
    getPreferences.mockResolvedValue([]);
    getRecommendations.mockResolvedValue([testRecommendation]);
    getRecommendationAnalytics.mockResolvedValue(null);
  });

  test("navigates from song selection to recommendations using the navbar", async () => {
    const user = userEvent.setup();

    renderApp("/songs");

    expect(
      await screen.findByRole("heading", {
        name: "Select Songs You Like",
      })
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("link", {
        name: "Recommendations",
        exact: true,
      })
    );

    expect(
      screen.getByTestId("current-route")
    ).toHaveTextContent(/^\/recommendations$/);

    const main = screen.getByRole("main");

    expect(
      await within(main).findByRole("heading", {
        name: "Your Recommendations",
      })
    ).toBeInTheDocument();

    expect(
      await within(main).findByText("Another Rock Song")
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("heading", {
        name: "Select Songs You Like",
      })
    ).not.toBeInTheDocument();

    expect(screen.getAllByRole("main")).toHaveLength(1);
  });

  test("navigates from recommendations back to song selection", async () => {
    const user = userEvent.setup();

    renderApp("/recommendations");

    expect(
      await screen.findByText("Another Rock Song")
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("link", {
        name: "Select Songs",
        exact: true,
      })
    );

    expect(
      screen.getByTestId("current-route")
    ).toHaveTextContent(/^\/songs$/);

    expect(
      await screen.findByRole("heading", {
        name: "Select Songs You Like",
      })
    ).toBeInTheDocument();

    expect(
      screen.queryByText("Another Rock Song")
    ).not.toBeInTheDocument();

    expect(screen.getAllByRole("main")).toHaveLength(1);
  });

  test("opens recommendations through the song selection workflow", async () => {
    const user = userEvent.setup();

    renderApp("/songs");

    await screen.findByRole("heading", {
      name: "Select Songs You Like",
    });

    await user.click(
      screen.getByRole("link", {
        name: "Get Recommendations",
      })
    );

    expect(
      screen.getByTestId("current-route")
    ).toHaveTextContent(/^\/recommendations$/);

    expect(
      await screen.findByRole("heading", {
        name: "Your Recommendations",
      })
    ).toBeInTheDocument();

    expect(
      await screen.findByText("Another Rock Song")
    ).toBeInTheDocument();

    expect(
      screen.getByText("75% match")
    ).toBeInTheDocument();
  });

  test("navigates to the lazy-loaded dashboard and renders its content", async () => {
    const user = userEvent.setup();

    renderApp("/songs");

    await screen.findByRole("heading", {
      name: "Select Songs You Like",
    });

    await user.click(
      screen.getByRole("link", {
        name: "Dashboard",
        exact: true,
      })
    );

    expect(
      screen.getByTestId("current-route")
    ).toHaveTextContent(/^\/dashboard$/);

    const main = screen.getByRole("main");

    // Allow additional time for the first lazy-loaded import.
    expect(
      await within(main).findByRole(
        "heading",
        { name: "Your Music Dashboard" },
        { timeout: DASHBOARD_TIMEOUT }
      )
    ).toBeInTheDocument();

    expect(
      await within(main).findByRole(
        "heading",
        { name: "No saved songs yet" },
        { timeout: DASHBOARD_TIMEOUT }
      )
    ).toBeInTheDocument();

    expect(
      screen.queryByText("Loading dashboard...")
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("heading", {
        name: "Select Songs You Like",
      })
    ).not.toBeInTheDocument();

    expect(screen.getAllByRole("main")).toHaveLength(1);
  }, 15000);

  test("navigates from the dashboard to recommendations", async () => {
    const user = userEvent.setup();

    renderApp("/dashboard");

    await screen.findByRole(
      "heading",
      { name: "Your Music Dashboard" },
      { timeout: DASHBOARD_TIMEOUT }
    );

    await screen.findByRole(
      "heading",
      { name: "No saved songs yet" },
      { timeout: DASHBOARD_TIMEOUT }
    );

    await user.click(
      screen.getByRole("link", {
        name: "Recommendations",
        exact: true,
      })
    );

    expect(
      screen.getByTestId("current-route")
    ).toHaveTextContent(/^\/recommendations$/);

    expect(
      await screen.findByRole("heading", {
        name: "Your Recommendations",
      })
    ).toBeInTheDocument();

    expect(
      await screen.findByText("Another Rock Song")
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("heading", {
        name: "Your Music Dashboard",
      })
    ).not.toBeInTheDocument();

    expect(screen.getAllByRole("main")).toHaveLength(1);
  }, 15000);

  test("ignores outdated recommendation responses after navigating away and returning", async () => {
    const user = userEvent.setup();

    let resolveOldRequest;

    const oldRequest = new Promise((resolve) => {
      resolveOldRequest = resolve;
    });

    const outdatedRecommendation = {
      ...testRecommendation,
      id: "outdated-song",
      title: "Outdated Recommendation",
      score: 40,
    };

    getRecommendations
      .mockReturnValueOnce(oldRequest)
      .mockResolvedValueOnce([testRecommendation]);

    renderApp("/recommendations");

    // Verify that the original request remains pending.
    expect(
      await screen.findByText("Loading recommendations...")
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(getRecommendations).toHaveBeenCalledTimes(1);
    });

    // Navigate away while the request is still pending.
    await user.click(
      screen.getByRole("link", {
        name: "Select Songs",
        exact: true,
      })
    );

    expect(
      await screen.findByRole("heading", {
        name: "Select Songs You Like",
      })
    ).toBeInTheDocument();

    expect(
      screen.queryByText("Loading recommendations...")
    ).not.toBeInTheDocument();

    // Return and retrieve fresh recommendations.
    await user.click(
      screen.getByRole("link", {
        name: "Recommendations",
        exact: true,
      })
    );

    expect(
      await screen.findByText("Another Rock Song")
    ).toBeInTheDocument();

    expect(getRecommendations).toHaveBeenCalledTimes(2);

    // Complete the previous request after the fresh results.
    await act(async () => {
      resolveOldRequest([outdatedRecommendation]);
      await oldRequest;
    });

    // The outdated result must not replace the current results.
    expect(
      screen.getByText("Another Rock Song")
    ).toBeInTheDocument();

    expect(
      screen.getByText("75% match")
    ).toBeInTheDocument();

    expect(
      screen.queryByText("Outdated Recommendation")
    ).not.toBeInTheDocument();

    expect(
      screen.queryByText("40% match")
    ).not.toBeInTheDocument();

    expect(
      screen.getByTestId("current-route")
    ).toHaveTextContent(/^\/recommendations$/);

    expect(screen.getAllByRole("main")).toHaveLength(1);
  });
});
