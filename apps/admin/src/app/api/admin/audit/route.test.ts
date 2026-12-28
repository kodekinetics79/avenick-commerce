import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ logs: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: vi.fn() }));
vi.mock("@avenick/auth", () => ({
  ADMIN_ROLES: ["ADMIN", "SUPER_ADMIN"],
  guarded: (_options: unknown, handler: (ctx: { req: NextRequest }) => unknown) => (req: NextRequest) => handler({ req }),
  parsePagination: () => ({ page: 1, limit: 50 }), paginationMeta: () => ({}), jsonOk: (data: unknown) => Response.json(data),
}));
vi.mock("@avenick/database", () => ({ getAuditLogs: mocks.logs, normalizeAuditPagination: (value: unknown) => value, AuditAction: { UPDATE: "UPDATE" } }));
import { GET } from "./route";
beforeEach(() => { vi.clearAllMocks(); mocks.logs.mockResolvedValue({ logs: [], total: 0 }); });
it("forwards all supported exact audit filters", async () => {
  await GET(new NextRequest("http://admin.test/api/admin/audit?sellerId=seller&companyId=company&actorId=actor&entityType=PurchaseOrder&entityId=po"));
  expect(mocks.logs).toHaveBeenCalledWith(expect.objectContaining({ sellerId: "seller", companyId: "company", actorId: "actor", entityId: "po", entityType: "PurchaseOrder" }));
});
