import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ buyerId: vi.fn(), count: vi.fn() }));
vi.mock("@/lib/signed-in-buyer", () => ({ signedInBuyerId: mocks.buyerId }));
vi.mock("@avenick/database", () => ({ countUnreadNotifications: mocks.count }));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));

import { GET } from "./route";

beforeEach(() => vi.clearAllMocks());

it("refuses a signed-out or revoked session", async () => {
  mocks.buyerId.mockResolvedValue(null);
  const res = await GET();
  expect(res.status).toBe(401);
  expect(mocks.count).not.toHaveBeenCalled();
});

it("returns the signed-in buyer's own unread count, uncached", async () => {
  mocks.buyerId.mockResolvedValue("cbuyer00000001");
  mocks.count.mockResolvedValue(3);
  const res = await GET();
  expect(await res.json()).toEqual({ success: true, data: { unread: 3 } });
  expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  expect(mocks.count).toHaveBeenCalledWith("cbuyer00000001");
});
