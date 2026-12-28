import { describe, expect, it } from "vitest";
import { requireDurableSessionGate } from "../durable-session-gate";

const cutoff = new Date("2026-12-26T12:00:00.500Z");
const before = Math.floor(cutoff.getTime() / 1000);
const user = {
  role: "SELLER_OWNER",
  status: "ACTIVE",
  deletedAt: null,
  sessionsValidAfter: cutoff,
};
const session = { user: { id: "owner", role: "CONSUMER" }, authAt: before };

describe("requireDurableSessionGate", () => {
  it("refuses authAt before the persisted cutoff, including the same second", () => {
    expect(requireDurableSessionGate(session, user)).toBe(false);
  });
  it("allows an undated legacy session when no cutoff exists", () => {
    expect(
      requireDurableSessionGate({ user: { id: "owner" } }, { ...user, sessionsValidAfter: null }),
    ).toBe(true);
  });
  it("refuses missing authAt when a cutoff exists", () => {
    expect(requireDurableSessionGate({ user: { id: "owner" } }, user)).toBe(false);
  });
  it("allows a fresh sign-in and narrows using the durable role", () => {
    expect(
      requireDurableSessionGate({ ...session, authAt: before + 1 }, user, ["SELLER_OWNER"]),
    ).toBe(true);
  });
  it("refuses a durable role outside the allowed roles", () => {
    expect(requireDurableSessionGate({ ...session, authAt: before + 1 }, user, ["ADMIN"])).toBe(
      false,
    );
  });
  it.each([null, { ...user, status: "SUSPENDED" }, { ...user, deletedAt: cutoff }])(
    "refuses an unavailable account",
    (row) => {
      expect(requireDurableSessionGate({ ...session, authAt: before + 1 }, row)).toBe(false);
    },
  );
  it.each([null, undefined, {}, { user: {} }])("refuses a missing session identity", (value) => {
    expect(requireDurableSessionGate(value, { ...user, sessionsValidAfter: null })).toBe(false);
  });
});
