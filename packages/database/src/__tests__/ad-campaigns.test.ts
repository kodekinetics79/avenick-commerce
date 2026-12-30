import { describe, expect, it } from "vitest";
import { AdCampaignInputError, parseAdCampaignInput } from "../services/ad-campaigns";

const valid = {
  advertiserName: "  Gulf Cables  ",
  videoUrl: "https://cdn.example.com/spot.mp4?v=2",
  clickUrl: "/products/cable",
  headlineEn: "Cable week",
  headlineAr: "أسبوع الكابلات",
  startsOn: "2027-01-01",
  endsOn: "2027-01-31",
};

describe("parseAdCampaignInput", () => {
  it("trims text and reads both dates as whole Riyadh days, end day included", () => {
    const parsed = parseAdCampaignInput(valid);
    expect(parsed.advertiserName).toBe("Gulf Cables");
    expect(parsed.startsAt.toISOString()).toBe("2026-12-31T21:00:00.000Z");
    expect(parsed.endsAt.toISOString()).toBe("2027-01-31T20:59:59.999Z");
  });

  it("allows a booking with no link", () => {
    expect(parseAdCampaignInput({ ...valid, clickUrl: "" }).clickUrl).toBeNull();
  });

  it.each([
    ["videoUrl", "http://cdn.example.com/spot.mp4"],
    ["videoUrl", "/spot.mp4"],
    ["videoUrl", "https://youtube.com/watch?v=abc"],
    ["videoUrl", "javascript:alert(1)//.mp4"],
    ["videoUrl", "https://user:pass@cdn.example.com/spot.mp4"],
    ["clickUrl", "javascript:alert(1)"],
    ["clickUrl", "//evil.example.com"],
    ["clickUrl", "/\\evil.example.com"],
    ["clickUrl", "http://example.com"],
    ["advertiserName", "   "],
    ["headlineEn", "x".repeat(121)],
    ["headlineAr", ""],
    ["startsOn", "01/01/2027"],
    ["endsOn", "2027-02-31"],
    ["endsOn", "2026-12-01"],
  ])("refuses %s = %s", (field, value) => {
    expect(() => parseAdCampaignInput({ ...valid, [field]: value })).toThrowError(
      expect.objectContaining({ name: "AdCampaignInputError", field }),
    );
    expect(AdCampaignInputError).toBeDefined();
  });
});
