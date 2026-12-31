import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ admin: vi.fn(), decide: vi.fn() }));

vi.mock("@/lib/auth", () => ({ getCurrentAdmin: mocks.admin }));
vi.mock("@avenick/database", () => ({
  decideSellerNameChange: mocks.decide,
  SellerNameChangeError: class SellerNameChangeError extends Error {},
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));

import { SellerNameChangeError } from "@avenick/database";
import { PUT } from "./route";

const id = "cmseller00000000000000001";
const call = (body: unknown) =>
  PUT(
    new NextRequest("https://admin.test/x", { method: "PUT", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    { params: Promise.resolve({ id }) },
  );
const shown = { businessNameEn: "New name", businessNameAr: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.admin.mockResolvedValue({ userId: "admin-1" });
});

describe("seller name change decision route", () => {
  it("refuses a caller who is not an admin", async () => {
    mocks.admin.mockResolvedValue(null);
    expect((await call({ decision: "approve", ...shown })).status).toBe(403);
    expect(mocks.decide).not.toHaveBeenCalled();
  });

  it("requires a reason to reject", async () => {
    expect((await call({ decision: "reject", ...shown })).status).toBe(400);
    expect(mocks.decide).not.toHaveBeenCalled();
  });

  it("decides the name the admin was shown", async () => {
    expect((await call({ decision: "reject", ...shown, reason: "Not on the CR" })).status).toBe(200);
    expect(mocks.decide).toHaveBeenCalledWith({
      sellerId: id,
      actorId: "admin-1",
      decision: "reject",
      expected: shown,
      reason: "Not on the CR",
    });
  });

  it("answers 409 when the request moved on", async () => {
    mocks.decide.mockRejectedValue(new SellerNameChangeError("stale"));
    expect((await call({ decision: "approve", ...shown })).status).toBe(409);
  });
});
