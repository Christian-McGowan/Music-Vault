import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadRecommendationCsv } from "./recommendationCsvApi";

describe("SCRUM-239 / SCRUM-220 - Recommendation CSV Download Service", () => {
  const userId = "11111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:musicvault-test"),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Inherited test, strengthened under SCRUM-220.
  it("downloads a CSV file from the recommendation export endpoint", async () => {
    const csv = "title,artist\r\nExample Song,Example Artist\r\n";

    fetch.mockResolvedValue({
      ok: true,
      headers: new Headers({
        "content-type": "text/csv; charset=utf-8",
      }),
      blob: async () => new Blob([csv], { type: "text/csv" }),
    });

    let clickedLink;

    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function () {
        clickedLink = this;
      });

    await downloadRecommendationCsv(userId);

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(
        `/api/recommendations/${userId}/export`
      )
    );

    expect(clickSpy).toHaveBeenCalledOnce();

    expect(clickedLink.download).toBe(
      "musicvault-recommendations.csv"
    );

    expect(clickedLink.getAttribute("href")).toBe(
      "blob:musicvault-test"
    );

    expect(clickedLink.isConnected).toBe(false);

    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(
      "blob:musicvault-test"
    );
  });

  it("rejects missing user IDs", async () => {
    await expect(downloadRecommendationCsv(""))
      .rejects.toThrow("A user ID is required.");

    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects unsuccessful export responses", async () => {
    fetch.mockResolvedValue({
      ok: false,
      status: 500,
    });

    await expect(downloadRecommendationCsv(userId))
      .rejects.toThrow("Unable to download recommendations.");

    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("rejects responses that are not CSV", async () => {
    fetch.mockResolvedValue({
      ok: true,
      headers: new Headers({
        "content-type": "application/json",
      }),
    });

    await expect(downloadRecommendationCsv(userId))
      .rejects.toThrow("Invalid CSV export response.");

    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  // SCRUM-220 - Reject malformed CSV media types.
  it("rejects invalid media types containing text/csv", async () => {
    fetch.mockResolvedValue({
      ok: true,
      headers: new Headers({
        "content-type": "text/csv-invalid",
      }),
    });

    await expect(downloadRecommendationCsv(userId))
      .rejects.toThrow("Invalid CSV export response.");

    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  // SCRUM-220 - Verify resource cleanup on download failure.
  it("cleans up resources when initiating a download fails", async () => {
    fetch.mockResolvedValue({
      ok: true,
      headers: new Headers({
        "content-type": "text/csv; charset=utf-8",
      }),
      blob: async () =>
        new Blob(
          ["title,artist\r\nExample Song,Example Artist\r\n"],
          { type: "text/csv" }
        ),
    });

    let clickedLink;

    vi.spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function () {
        clickedLink = this;
        throw new Error("Download initiation failed");
      });

    await expect(downloadRecommendationCsv(userId))
      .rejects.toThrow("Download initiation failed");

    expect(clickedLink).toBeDefined();
    expect(clickedLink.isConnected).toBe(false);

    expect(URL.revokeObjectURL).toHaveBeenCalledWith(
      "blob:musicvault-test"
    );
  });

  // SCRUM-220 - Verify network failure handling.
  it("does not create download resources after a network failure", async () => {
    fetch.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(downloadRecommendationCsv(userId))
      .rejects.toThrow("Failed to fetch");

    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });
});
