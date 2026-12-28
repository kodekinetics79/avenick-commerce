import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rows: vi.fn(), count: vi.fn() }));
vi.mock("../index", () => ({ db: { auditLog: { findMany: mocks.rows, count: mocks.count } } }));
import { getAuditLogs } from "../services/audit";
beforeEach(() => { vi.resetAllMocks(); mocks.rows.mockResolvedValue([]); mocks.count.mockResolvedValue(0); });
describe("admin audit consumption", () => {
  it("bounds malformed pagination before querying Prisma", async () => {
    await getAuditLogs({ page: Infinity, limit: NaN });
    expect(mocks.rows).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 50 }));
    await getAuditLogs({ page: 1e20, limit: 1e20 });
    expect(mocks.rows).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 999900, take: 100 }));
  });
  it("applies exact company and entity boundaries to both rows and count", async () => {
    await getAuditLogs({ page: 1, limit: 50, companyId: "company", sellerId: "seller", entityType: "PurchaseOrder", entityId: "po", actorId: "admin" } as Parameters<typeof getAuditLogs>[0]);
    const where = { companyId: "company", sellerId: "seller", entityType: "PurchaseOrder", entityId: "po", actorId: "admin" };
    expect(mocks.rows).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(mocks.count).toHaveBeenCalledWith({ where });
  });
  it("uses a stable tie-breaker for events written in the same transaction", async () => {
    await getAuditLogs({ page: 2, limit: 10 });
    expect(mocks.rows).toHaveBeenCalledWith(expect.objectContaining({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: 10, take: 10 }));
  });
});
