// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VideoAd } from "../video-ad";

const page = vi.hoisted(() => ({ path: "/", locale: "en", reducedMotion: false }));
vi.mock("next-intl", () => ({ useLocale: () => page.locale }));
vi.mock("next/navigation", () => ({ usePathname: () => page.path }));

const ad = {
  id: "ad-1",
  advertiserName: "Gulf Cables",
  videoUrl: "https://cdn.example.com/spot.mp4",
  clickUrl: "https://gulfcables.example.com/offer",
  headlineEn: "Cable week",
  headlineAr: "أسبوع الكابلات",
};
let ads: unknown[];
let play: ReturnType<typeof vi.fn>;
const fetchMock = vi.fn(async (url: string) => new Response(url === "/api/ads/active" ? JSON.stringify({ success: true, data: ads }) : null, { status: 200 }));
const events = () => fetchMock.mock.calls.map(([url]) => url).filter((url) => url !== "/api/ads/active");

beforeEach(() => {
  ads = [ad];
  Object.assign(page, { path: "/", locale: "en", reducedMotion: false });
  sessionStorage.clear();
  fetchMock.mockClear();
  play = vi.fn(async () => {});
  HTMLMediaElement.prototype.play = play as unknown as () => Promise<void>;
  HTMLMediaElement.prototype.pause = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: page.reducedMotion && query.includes("reduce") }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const shown = () => screen.findByRole("complementary", { name: /Advertisement|إعلان/ });
const video = (box: HTMLElement) => box.querySelector("video")!;

it("is disclosed as an ad, plays muted and links out as sponsored", async () => {
  render(<VideoAd />);
  const box = await shown();
  expect(box.textContent).toContain("Ad · Gulf Cables");
  await waitFor(() => expect(play).toHaveBeenCalled());
  expect(video(box).muted).toBe(true);
  const link = screen.getByRole("link", { name: /Cable week/ });
  expect(link.getAttribute("rel")).toBe("sponsored noopener noreferrer");
  expect(link.getAttribute("target")).toBe("_blank");
});

it("renders nothing when nobody has booked the slot", async () => {
  ads = [];
  const { container } = render(<VideoAd />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(container.innerHTML).toBe("");
});

it.each(["/cart", "/checkout", "/login", "/account/orders", "/b2b"])("stays off %s", (path) => {
  page.path = path;
  render(<VideoAd />);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("waits for the visitor to press play when reduced motion is requested", async () => {
  page.reducedMotion = true;
  render(<VideoAd />);
  await shown();
  expect(play).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Play video" }));
  expect(play).toHaveBeenCalledTimes(1);
});

it("can be unmuted", async () => {
  render(<VideoAd />);
  const box = await shown();
  fireEvent.click(screen.getByRole("button", { name: "Turn sound on" }));
  expect(video(box).muted).toBe(false);
  expect(screen.getByRole("button", { name: "Turn sound off" })).toBeTruthy();
});

it("stays closed for the rest of the visit once closed", async () => {
  render(<VideoAd />);
  await shown();
  fireEvent.click(screen.getByRole("button", { name: "Close ad" }));
  expect(screen.queryByRole("complementary")).toBeNull();
  cleanup();
  fetchMock.mockClear();
  render(<VideoAd />);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("counts one view per visit and each click", async () => {
  render(<VideoAd />);
  await shown();
  await waitFor(() => expect(events()).toEqual(["/api/ads/ad-1/event?type=view"]));
  fireEvent.click(screen.getByRole("link", { name: /Cable week/ }));
  cleanup();
  render(<VideoAd />);
  await shown();
  expect(events()).toEqual(["/api/ads/ad-1/event?type=view", "/api/ads/ad-1/event?type=click"]);
});

it("disappears rather than showing a black box when the video cannot load", async () => {
  render(<VideoAd />);
  fireEvent.error(video(await shown()));
  expect(screen.queryByRole("complementary")).toBeNull();
});

it("speaks Arabic on the Arabic storefront", async () => {
  page.locale = "ar";
  render(<VideoAd />);
  const box = await shown();
  expect(box.textContent).toContain("إعلان · Gulf Cables");
  expect(box.textContent).toContain("أسبوع الكابلات");
  expect(screen.getByRole("button", { name: "إغلاق الإعلان" })).toBeTruthy();
});

it("may load video from any https host, which the policy blocks by default", async () => {
  // @ts-expect-error — plain .mjs config module, no types
  const { securityHeadersRoute } = await import("@avenick/config/security-headers");
  const csp = (options?: object): string =>
    securityHeadersRoute(options).headers.find((h: { key: string }) => h.key === "Content-Security-Policy").value;
  expect(csp({ mediaSrc: ["https:"] })).toContain("media-src 'self' https:");
  expect(csp()).not.toContain("media-src");
  const { readFileSync } = await import("node:fs");
  expect(readFileSync("next.config.mjs", "utf8")).toContain('mediaSrc: ["https:"]');
});
