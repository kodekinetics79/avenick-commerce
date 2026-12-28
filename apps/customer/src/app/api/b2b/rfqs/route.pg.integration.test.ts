import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";

const session = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: session.auth }));
import { POST } from "./route";

const stamp = `b2b-route-audit-${Date.now()}`;
let buyerId: string, approverId: string, ownerId: string, companyId: string, sellerId: string;
const request = (body: unknown) => POST(new Request("http://localhost/api/b2b/rfqs", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}));
const payload = (key: string) => ({
  creationKey: `${stamp}-${key}`, sellerIds: [sellerId], items: [{ nameEn: "Audit pump", quantity: 2 }],
  responseDueAt: new Date(Date.now() + 86400000).toISOString(),
  awardByAt: new Date(Date.now() + 172800000).toISOString(),
  requiredBy: new Date(Date.now() + 259200000).toISOString(),
});
const login = (id: string) => session.auth.mockResolvedValue({ user: { id }, authAt: Math.floor(Date.now() / 1000) });

integrationSuite()("company RFQ HTTP boundary with current PostgreSQL principals", () => {
  beforeAll(async () => {
    const users = await Promise.all((["COMPANY_BUYER", "COMPANY_APPROVER", "SELLER_OWNER"] as const).map((role) =>
      db.user.create({ data: { email: `${stamp}-${role}@example.test`, firstName: "Audit", lastName: role, role, status: "ACTIVE" } })));
    [buyerId, approverId, ownerId] = users.map((user) => user.id) as [string, string, string];
    const company = await db.company.create({ data: { nameEn: stamp, industry: "OTHER", size: "SMALL", country: "SA", city: "Riyadh", status: "ACTIVE", members: { create: [
      { userId: buyerId, role: "COMPANY_BUYER" }, { userId: approverId, role: "COMPANY_APPROVER" },
    ] } } });
    companyId = company.id;
    sellerId = (await db.sellerProfile.create({ data: { userId: ownerId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" } })).id;
  });
  afterAll(async () => {
    const userIds = [buyerId, approverId, ownerId].filter(Boolean);
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
      await tx.notification.deleteMany({ where: { userId: { in: userIds } } });
      if (companyId) {
        await tx.auditLog.deleteMany({ where: { companyId } });
        await tx.rFQSupplierInvitation.deleteMany({ where: { rfq: { companyId } } });
        await tx.rFQItem.deleteMany({ where: { rfq: { companyId } } });
        await tx.rFQRequest.deleteMany({ where: { companyId } });
        await tx.companyMember.deleteMany({ where: { companyId } });
        await tx.company.delete({ where: { id: companyId } });
      }
      if (sellerId) await tx.sellerProfile.delete({ where: { id: sellerId } });
      await tx.user.deleteMany({ where: { id: { in: userIds } } });
    });
  });
  it("returns one persisted company RFQ and invitations on simultaneous exact retries", async () => {
    login(buyerId);
    const body = { ...payload("replay"), companyId: "foreign", currency: "USD" };
    const responses = await Promise.all([request(body), request(body)]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const [first, second] = await Promise.all(responses.map((response) => response.json()));
    expect(first.data.id).toBe(second.data.id);
    const rows = await db.rFQRequest.findMany({ where: { companyId }, include: { invitations: true } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ buyerId, currency: "SAR" });
    expect(rows[0]!.invitations).toHaveLength(1);
    expect((await request({ ...body, notes: "Changed requirements" })).status).toBe(409);
  });
  it.each(["past", "duplicate", "seller"])("returns a useful client refusal for %s input, with no writes", async (kind) => {
    login(buyerId);
    const body = payload(kind);
    if (kind === "past") body.responseDueAt = "2020-01-01T00:00:00Z";
    if (kind === "duplicate") body.sellerIds = [sellerId, sellerId];
    if (kind === "seller") body.sellerIds = ["cmissing00000000000001"];
    const response = await request(body);
    expect(response.status).toBe(kind === "seller" ? 409 : 400);
    expect((await response.json()).success).toBe(false);
    expect(await db.rFQRequest.count({ where: { creationKey: body.creationKey } })).toBe(0);
  });
  it("refuses an approver-only principal as 403 rather than a server error", async () => {
    login(approverId);
    expect((await request(payload("approver"))).status).toBe(403);
  });
  it("refuses revoked sessions before writing", async () => {
    login(buyerId);
    await db.user.update({ where: { id: buyerId }, data: { sessionsValidAfter: new Date(Date.now() + 1000) } });
    expect((await request(payload("revoked"))).status).toBe(401);
  });
});
