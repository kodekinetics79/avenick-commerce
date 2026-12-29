import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ setPayoutStatus: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: vi.fn() }));
vi.mock("@avenick/auth", () => ({ guarded: (_: unknown, handler: unknown) => handler, jsonOk: (data: unknown) => Response.json(data), ApiError: class extends Error {}, ADMIN_ROLES: [] }));
vi.mock("@avenick/auth/rate-limit", () => ({ readJsonBodyResult: async () => ({ ok: true, data: { status: "PROCESSING" } }) }));
vi.mock("@avenick/database", () => ({ PayoutStatus: { PROCESSING: "PROCESSING" }, setPayoutStatus: mocks.setPayoutStatus }));
import { PATCH } from "./route";

it("answers with the amount to send, which starting a transfer may have netted", async () => {
  mocks.setPayoutStatus.mockResolvedValue({ id: "p1", status: "PROCESSING", processedAt: null, amount: "100.00" });
  const res = await (PATCH as unknown as (ctx: unknown) => Promise<Response>)({ req: {}, params: { id: "p1" }, userId: "admin" });
  expect(await res.json()).toEqual({ id: "p1", status: "PROCESSING", processedAt: null, amount: "100.00" });
});
