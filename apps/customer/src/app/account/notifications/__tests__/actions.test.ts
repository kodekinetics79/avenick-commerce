import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  buyerId: vi.fn(),
  one: vi.fn(),
  all: vi.fn(),
  redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }),
  revalidate: vi.fn(),
}));

vi.mock("@/lib/signed-in-buyer", () => ({ signedInBuyerId: mocks.buyerId }));
vi.mock("@avenick/database", () => ({ markNotificationRead: mocks.one, markAllNotificationsRead: mocks.all }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { markAllRead, markRead } from "../actions";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.buyerId.mockResolvedValue("cbuyer00000001");
});

it("requires sign-in", async () => {
  mocks.buyerId.mockResolvedValue(null);
  await expect(markAllRead()).rejects.toThrow("REDIRECT /login?callbackUrl=%2Faccount%2Fnotifications");
  await expect(markRead("cnotice0000001")).rejects.toThrow("REDIRECT /login?callbackUrl=%2Faccount%2Fnotifications");
  expect(mocks.one).not.toHaveBeenCalled();
  expect(mocks.all).not.toHaveBeenCalled();
});

it("marks only the signed-in buyer's rows", async () => {
  await markRead("cnotice0000001");
  expect(mocks.one).toHaveBeenCalledWith("cbuyer00000001", "cnotice0000001");
  await markAllRead();
  expect(mocks.all).toHaveBeenCalledWith("cbuyer00000001");
  expect(mocks.revalidate).toHaveBeenCalledWith("/account/notifications");
});

it("ignores a malformed id", async () => {
  await markRead("not an id");
  expect(mocks.one).not.toHaveBeenCalled();
});
