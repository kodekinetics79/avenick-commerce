import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), user: vi.fn(), list: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", () => ({
  buyerSupportTicketWhere: (userId: string) => ({ userId, OR: [] }),
  db: {
    user: { findUnique: mocks.user },
    supportTicket: { findMany: mocks.list, create: mocks.create },
  },
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));
vi.mock("@avenick/auth/rate-limit", () => ({
  RATE_LIMITS: { supportTicket: {} },
  checkRateLimit: async () => ({ ok: true }),
  readJsonBodyResult: async (req: Request) => ({ ok: true, data: await req.json() }),
}));
import { GET, POST } from "./route";
const cutoff = new Date("2026-12-26T12:00:00Z");
const at = cutoff.getTime() / 1000;
const row = { role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: cutoff };
const create = () =>
  POST(
    new NextRequest("https://test/api/support", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subject: "Help", description: "Please help", category: "ACCOUNT" }),
    }),
  );
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue(row);
  mocks.list.mockResolvedValue([]);
  mocks.create.mockResolvedValue({ id: "ticket" });
});
describe.each([
  { name: "list", run: GET, denial: 401 },
  { name: "create", run: create, denial: 403 },
])("support $name session cutoff", ({ run, denial }) => {
  it.each([at - 1, undefined])(
    "refuses revoked or undated sessions (authAt=%s)",
    async (authAt) => {
      mocks.auth.mockResolvedValue({ user: { id: "buyer" }, authAt });
      expect((await run()).status).toBe(denial);
      expect(mocks.list).not.toHaveBeenCalled();
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );
  it.each(["fresh", "no-cutoff"])("preserves %s access", async (kind) => {
    mocks.auth.mockResolvedValue({
      user: { id: "buyer" },
      ...(kind === "fresh" ? { authAt: at + 1 } : {}),
    });
    if (kind === "no-cutoff") mocks.user.mockResolvedValue({ ...row, sessionsValidAfter: null });
    expect((await run()).status).toBe(200);
    expect(mocks.user).toHaveBeenCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ sessionsValidAfter: true }) }),
    );
  });
});
it("retains the existing support-list scope for an unrevoked suspended customer", async () => {
  mocks.auth.mockResolvedValue({ user: { id: "buyer" } });
  mocks.user.mockResolvedValue({ ...row, status: "SUSPENDED", sessionsValidAfter: null });
  expect((await GET()).status).toBe(200);
  expect(mocks.list).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ userId: "buyer", OR: expect.any(Array) }),
    }),
  );
});
