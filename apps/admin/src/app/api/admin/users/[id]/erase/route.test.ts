import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ erase: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: vi.fn() }));
vi.mock("@avenick/auth", () => ({ guarded: (_: unknown, handler: unknown) => handler, jsonOk: (data: unknown) => Response.json(data), ApiError: class extends Error { constructor(message: string, public status: number) { super(message); } } }));
vi.mock("@avenick/auth/rate-limit", () => ({ readJsonBodyResult: async () => ({ ok: true, data: { confirm: "ERASE" } }) }));
vi.mock("@avenick/database", () => ({ UserRole: { SUPER_ADMIN: "SUPER_ADMIN" }, eraseUserData: mocks.erase }));
import { POST } from "./route";
const invoke = () => (POST as unknown as (ctx: unknown) => Promise<Response>)({ req: {}, params: { id: "subject" }, userId: "admin", log: { warn: vi.fn() } });
beforeEach(() => { vi.resetAllMocks(); mocks.erase.mockResolvedValue({}); });
it("carries the super-admin policy into the locked database operation", async () => {
  await invoke();
  expect(mocks.erase).toHaveBeenCalledWith("subject", "admin", { requiredRole: "SUPER_ADMIN" });
});
it("maps a durable authority refusal to 403 instead of a server failure", async () => {
  mocks.erase.mockRejectedValue(new Error("An active platform administrator is required to erase user data"));
  await expect(invoke()).rejects.toMatchObject({ status: 403 });
});
