import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db, lockUserCommerceRows } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
// Keep the real guarded authentication/status/session-cutoff boundary without
// importing NextAuth's runtime configuration into a Node unit-test loader.
vi.mock("@avenick/auth", async () => import("@avenick/auth/api"));
import { GET, POST } from "../route";
const run = integrationSuite();
const stamp = `task5-notify-${Date.now()}`;
let ownerId = "", otherOwnerId = "", staffId = "", buyerId = "", sellerId = "", otherSellerId = "";
let rfqAId = "", rfqBId = "";
let ownId = "", rfqId = "", foreignRfqId = "", foreignSellerId = "", companyId = "", otherUserId = "";
const get = () => GET(new NextRequest("http://localhost/api/notifications"));
const post = (id?: string) => POST(new NextRequest("http://localhost/api/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(id ? { id } : {}) }));
run("seller notification organization boundary", () => {
  beforeAll(async () => {
    const users = await Promise.all(["owner", "other", "staff", "buyer"].map((name) => db.user.create({ data: {
      email: `${stamp}-${name}@example.test`, firstName: name, lastName: "Notification", status: "ACTIVE", role: name === "staff" ? "SELLER_STAFF" : name === "buyer" ? "CONSUMER" : "SELLER_OWNER",
    } })));
    [ownerId, otherOwnerId, staffId, buyerId] = users.map((row) => row.id) as [string, string, string, string];
    const sellers = await Promise.all([ownerId, otherOwnerId].map((userId, i) => db.sellerProfile.create({ data: { userId, businessNameEn: `${stamp}-${i}`, crNumber: `${stamp}-${i}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } })));
    [sellerId, otherSellerId] = sellers.map((row) => row.id) as [string, string];
    await db.sellerMembership.create({ data: { userId: staffId, sellerId, permissions: ["rfqs.view"], isActive: true } });
    const rfqs = await Promise.all([sellerId, otherSellerId].map((id, i) => db.rFQRequest.create({ data: {
      buyerId, rfqNumber: `${stamp}-${i}`, status: "SUBMITTED", invitations: { create: { sellerId: id, invitedById: buyerId } },
    } })));
    [rfqAId, rfqBId] = rfqs.map((row) => row.id) as [string, string];
    const notifications = await Promise.all([
      db.notification.create({ data: { userId: staffId, type: "SYSTEM", titleEn: "Account", bodyEn: "Personal update" } }),
      db.notification.create({ data: { userId: staffId, type: "RFQ", titleEn: "Current RFQ", bodyEn: "Invited organization", data: { rfqId: rfqAId } } }),
      // Same recipient, different organization context: historical/retargeted
      // recipients must not make an RFQ invitation public to their new seller.
      db.notification.create({ data: { userId: staffId, type: "RFQ", titleEn: "Foreign RFQ", bodyEn: "Other organization requirements", data: { rfqId: rfqBId } } }),
      db.notification.create({ data: { userId: staffId, type: "PAYOUT", titleEn: "Foreign seller", bodyEn: "Other organization payout", data: { sellerId: otherSellerId } } }),
      db.notification.create({ data: { userId: staffId, type: "SYSTEM", titleEn: "Buyer company", bodyEn: "Other portal organization", data: { companyId: "prior-buyer-company" } } }),
      db.notification.create({ data: { userId: otherOwnerId, type: "SYSTEM", titleEn: "Other recipient", bodyEn: "Other user private update" } }),
    ]);
    [ownId, rfqId, foreignRfqId, foreignSellerId, companyId, otherUserId] = notifications.map((row) => row.id) as [string, string, string, string, string, string];
  });
  beforeEach(async () => {
    mocks.auth.mockResolvedValue({ user: { id: staffId, role: "SELLER_STAFF" } });
    await db.user.update({ where: { id: staffId }, data: { status: "ACTIVE", role: "SELLER_STAFF", sessionsValidAfter: null } });
    await db.sellerProfile.update({ where: { id: sellerId }, data: { status: "ACTIVE" } });
    await db.sellerMembership.update({ where: { userId: staffId }, data: { isActive: true, permissions: ["rfqs.view"] } });
    await db.notification.updateMany({ where: { userId: { in: [staffId, otherOwnerId] } }, data: { isRead: false } });
  });
  afterAll(async () => {
    const ids = [ownerId, otherOwnerId, staffId, buyerId].filter(Boolean);
    await db.notification.deleteMany({ where: { userId: { in: ids } } });
    await db.rFQSupplierInvitation.deleteMany({ where: { rfqId: { in: [rfqAId, rfqBId] } } });
    await db.rFQRequest.deleteMany({ where: { id: { in: [rfqAId, rfqBId] } } });
    await db.sellerMembership.deleteMany({ where: { userId: staffId } });
    await db.sellerProfile.deleteMany({ where: { id: { in: [sellerId, otherSellerId] } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  });
  it("reads only the recipient's current seller context and returns a safe DTO", async () => {
    const response = await get(); expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.items.map((row: { id: string }) => row.id).sort()).toEqual([ownId, rfqId].sort());
    expect(body.data.unread).toBe(2);
    expect(body.data.items[0]).not.toHaveProperty("userId");
    expect(body.data.items[0]).not.toHaveProperty("data");
  });
  it("mark-all and direct IDs cannot mutate foreign organization or recipient notifications", async () => {
    expect((await (await post(foreignRfqId)).json()).data.updated).toBe(0);
    expect((await (await post(otherUserId)).json()).data.updated).toBe(0);
    expect((await (await post()).json()).data.updated).toBe(2);
    const rows = await db.notification.findMany({ where: { id: { in: [foreignRfqId, foreignSellerId, companyId, otherUserId] } } });
    expect(rows.every((row) => !row.isRead)).toBe(true);
  });
  it("does not expose or mark RFQ notifications after the RFQ permission is revoked", async () => {
    await db.sellerMembership.update({ where: { userId: staffId }, data: { permissions: ["catalog.view"] } });
    const body = await (await get()).json();
    expect(body.data.items.map((row: { id: string }) => row.id)).toEqual([ownId]);
    expect((await (await post(rfqId)).json()).data.updated).toBe(0);
  });
  it.each(["membership", "seller", "role", "user"])("denies reads and marks after current %s access is revoked", async (boundary) => {
    if (boundary === "membership") await db.sellerMembership.update({ where: { userId: staffId }, data: { isActive: false } });
    if (boundary === "seller") await db.sellerProfile.update({ where: { id: sellerId }, data: { status: "SUSPENDED" } });
    if (boundary === "role") await db.user.update({ where: { id: staffId }, data: { role: "CONSUMER" } });
    if (boundary === "user") await db.user.update({ where: { id: staffId }, data: { status: "SUSPENDED" } });
    expect((await get()).status).toBe(403);
    expect((await post()).status).toBe(403);
    expect(await db.notification.count({ where: { userId: staffId, isRead: true } })).toBe(0);
  });
  it("rechecks a membership revoked between the request guard and mark-all commit", async () => {
    let pending!: Promise<Response>;
    await db.$transaction(async (tx) => {
      await lockUserCommerceRows(tx, [staffId]);
      await tx.sellerMembership.update({ where: { userId: staffId }, data: { isActive: false } });
      const [backend] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      pending = post();
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const blocked = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pid FROM pg_stat_activity WHERE ${backend!.pid} = ANY(pg_blocking_pids(pid))`;
        if (blocked.length) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error("Notification mark never waited on the actor fence");
    });
    expect((await pending).status).toBe(403);
    expect(await db.notification.count({ where: { userId: staffId, isRead: true } })).toBe(0);
  });

  it("preserves unauthenticated and revoked-session refusals", async () => {
    mocks.auth.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await post()).status).toBe(401);
    mocks.auth.mockResolvedValue({ user: { id: staffId, role: "SELLER_STAFF" } });
    await db.user.update({ where: { id: staffId }, data: { sessionsValidAfter: new Date() } });
    expect((await get()).status).toBe(401);
    expect((await post()).status).toBe(401);
  });
});
