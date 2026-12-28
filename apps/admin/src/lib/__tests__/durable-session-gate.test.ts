import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), user: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", () => ({ db: { user: { findUnique: mocks.user } } }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
}));
import { getCurrentAdmin, requireAdminSession } from "../auth";
const cutoff = new Date("2026-12-26T12:00:00Z");
const at = cutoff.getTime() / 1000;
beforeEach(() => {
  vi.resetAllMocks();
});
describe.each(["ADMIN", "SUPER_ADMIN"])("admin durable session: %s", (role) => {
  beforeEach(() => {
    mocks.user.mockResolvedValue({
      id: "admin",
      role,
      status: "ACTIVE",
      deletedAt: null,
      sessionsValidAfter: cutoff,
    });
  });
  it.each([at - 1, undefined])(
    "refuses revoked or undated sessions (authAt=%s)",
    async (authAt) => {
      mocks.auth.mockResolvedValue({ user: { id: "admin", role }, authAt });
      expect(await getCurrentAdmin()).toBeNull();
      await expect(requireAdminSession()).rejects.toThrow("REDIRECT /login");
    },
  );
  it.each(["fresh", "no-cutoff"])("preserves %s access", async (kind) => {
    mocks.auth.mockResolvedValue({
      user: { id: "admin", role },
      ...(kind === "fresh" ? { authAt: at + 1 } : {}),
    });
    if (kind === "no-cutoff")
      mocks.user.mockResolvedValue({
        id: "admin",
        role,
        status: "ACTIVE",
        deletedAt: null,
        sessionsValidAfter: null,
      });
    expect(await getCurrentAdmin()).toMatchObject({ userId: "admin", role });
    expect(await requireAdminSession()).toMatchObject({ userId: "admin", role });
    expect(mocks.user).toHaveBeenCalledWith({
      where: { id: "admin" },
      select: expect.objectContaining({ sessionsValidAfter: true }),
    });
  });
});
