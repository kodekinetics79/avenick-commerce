import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class AdCampaignInputError extends Error {
    constructor(readonly field: string) { super(field); }
  }
  return { AdCampaignInputError, create: vi.fn(), toggle: vi.fn(), session: vi.fn(async () => ({ userId: "admin-1" })) };
});

vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.session }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock("@avenick/database", () => ({
  AdCampaignInputError: mocks.AdCampaignInputError,
  createAdCampaign: mocks.create,
  setAdCampaignActive: mocks.toggle,
}));

import { createVideoAd, setVideoAdActive } from "../actions";

const form = () => {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    advertiserName: "Gulf Cables", videoUrl: "https://cdn.example.com/a.mp4", clickUrl: "",
    headlineEn: "Cable week", headlineAr: "أسبوع الكابلات", startsOn: "2027-01-01", endsOn: "2027-01-31",
  })) data.set(key, value);
  return data;
};

beforeEach(() => { vi.clearAllMocks(); mocks.create.mockResolvedValue({ id: "ad-1" }); });

it("books the ad as the signed-in admin", async () => {
  await expect(createVideoAd(form())).rejects.toThrow("redirect:/campaigns/video-ads?saved=1");
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ advertiserName: "Gulf Cables", startsOn: "2027-01-01" }), "admin-1");
});

it("names the field that was wrong instead of crashing", async () => {
  mocks.create.mockRejectedValue(new mocks.AdCampaignInputError("videoUrl"));
  await expect(createVideoAd(form())).rejects.toThrow("redirect:/campaigns/video-ads?error=videoUrl");
});

it("does not swallow other failures", async () => {
  mocks.create.mockRejectedValue(new Error("database down"));
  await expect(createVideoAd(form())).rejects.toThrow("database down");
});

it("pauses and resumes as the signed-in admin", async () => {
  await setVideoAdActive("ad-1", false);
  expect(mocks.toggle).toHaveBeenCalledWith("ad-1", false, "admin-1");
});

it("does nothing for someone who is not an admin", async () => {
  mocks.session.mockRejectedValueOnce(new Error("forbidden"));
  await expect(createVideoAd(form())).rejects.toThrow("forbidden");
  expect(mocks.create).not.toHaveBeenCalled();
});
