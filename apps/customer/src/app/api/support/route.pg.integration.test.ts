import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db, createSellerSupportTicket } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
import { GET } from "./route";

const run = integrationSuite();
const stamp = `task9-support-${Date.now()}`;
let ownerId = "", staffId = "", otherOwnerId = "", buyerId = "";
let sellerId = "", otherSellerId = "", sellerTicketId = "", ownerTicketId = "", personalTicketId = "", customerTicketId = "";

async function readIds() {
  const response = await GET();
  expect(response.status).toBe(200);
  const body = await response.json();
  return body.data.map((ticket: { id: string }) => ticket.id) as string[];
}

run("customer portal access to Seller support conversations", () => {
  beforeAll(async () => {
    const users = await Promise.all(["owner", "staff", "other", "buyer"].map((name) => db.user.create({ data: {
      email: `${stamp}-${name}@example.test`, firstName: name, lastName: "Support",
      status: "ACTIVE", role: name === "staff" ? "SELLER_STAFF" : name === "buyer" ? "CONSUMER" : "SELLER_OWNER",
    } })));
    [ownerId, staffId, otherOwnerId, buyerId] = users.map((user) => user.id) as [string, string, string, string];
    const sellers = await Promise.all([ownerId, otherOwnerId].map((userId, i) => db.sellerProfile.create({ data: {
      userId, businessNameEn: `${stamp}-${i}`, crNumber: `${stamp}-${i}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE",
    } })));
    [sellerId, otherSellerId] = sellers.map((seller) => seller.id) as [string, string];
    await db.sellerMembership.create({ data: { userId: staffId, sellerId, isActive: true, permissions: ["support.view", "support.manage"] } });
    sellerTicketId = (await createSellerSupportTicket({ sellerId, actorId: staffId, subject: "Seller organization issue", description: "Internal organization detail" })).id;
    ownerTicketId = (await createSellerSupportTicket({ sellerId, actorId: ownerId, subject: "Owner issue", description: "Private owner detail" })).id;
    await db.supportMessage.create({ data: { ticketId: sellerTicketId, authorId: otherOwnerId, authorRole: "PLATFORM", body: "Sensitive organization reply" } });
    personalTicketId = (await db.supportTicket.create({ data: { userId: staffId, ticketNumber: `${stamp}-personal`, subject: "Personal account", description: "Personal request" } })).id;
    // Customer POST can associate a buyer's order ticket with a seller, but
    // does not create a SELLER-authored opening message. Later seller replies
    // must not convert that customer's own ticket into staff-only material.
    customerTicketId = (await db.supportTicket.create({ data: {
      userId: buyerId, sellerId, ticketNumber: `${stamp}-customer`, orderRef: `${stamp}-order`, subject: "Customer order", description: "Delivery question",
      replies: { create: { authorId: ownerId, authorRole: "SELLER", body: "Customer-visible answer" } },
    } })).id;
  });
  beforeEach(async () => {
    mocks.auth.mockResolvedValue({ user: { id: staffId, role: "SELLER_STAFF" } });
    await db.user.update({ where: { id: staffId }, data: { role: "SELLER_STAFF", status: "ACTIVE", deletedAt: null } });
    await db.user.update({ where: { id: ownerId }, data: { role: "SELLER_OWNER", status: "ACTIVE" } });
    await db.sellerProfile.update({ where: { id: sellerId }, data: { status: "ACTIVE", deletedAt: null } });
    await db.sellerMembership.upsert({ where: { userId: staffId },
      create: { userId: staffId, sellerId, isActive: true, permissions: ["support.view", "support.manage"] },
      update: { sellerId, isActive: true, permissions: ["support.view", "support.manage"] },
    });
  });
  afterAll(async () => {
    const ids = [ownerId, staffId, otherOwnerId, buyerId].filter(Boolean);
    await db.supportTicket.deleteMany({ where: { userId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await db.sellerMembership.deleteMany({ where: { userId: { in: ids } } });
    await db.sellerProfile.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  });
  it("retains current staff access without exposing other requesters' tickets", async () => {
    expect((await readIds()).sort()).toEqual([sellerTicketId, personalTicketId].sort());
  });
  it.each(["membership", "deleted membership", "role", "permission", "moved membership", "seller", "deleted seller"])(
    "hides the old organization's ticket and replies after revoking %s", async (boundary) => {
      if (boundary === "membership") await db.sellerMembership.update({ where: { userId: staffId }, data: { isActive: false } });
      if (boundary === "deleted membership") await db.sellerMembership.delete({ where: { userId: staffId } });
      if (boundary === "role") await db.user.update({ where: { id: staffId }, data: { role: "CONSUMER" } });
      if (boundary === "permission") await db.sellerMembership.update({ where: { userId: staffId }, data: { permissions: ["support.manage"] } });
      if (boundary === "moved membership") await db.sellerMembership.update({ where: { userId: staffId }, data: { sellerId: otherSellerId } });
      if (boundary === "seller") await db.sellerProfile.update({ where: { id: sellerId }, data: { status: "SUSPENDED" } });
      if (boundary === "deleted seller") await db.sellerProfile.update({ where: { id: sellerId }, data: { deletedAt: new Date() } });
      expect(await readIds()).toEqual([personalTicketId]);
      expect(JSON.stringify(await (await GET()).json())).not.toContain("Sensitive organization reply");
    },
  );
  it("honors wildcard grants and current owner authority", async () => {
    await db.sellerMembership.update({ where: { userId: staffId }, data: { permissions: ["*"] } });
    expect(await readIds()).toContain(sellerTicketId);
    mocks.auth.mockResolvedValue({ user: { id: ownerId, role: "SELLER_OWNER" } });
    expect(await readIds()).toEqual([ownerTicketId]);
    await db.user.update({ where: { id: ownerId }, data: { role: "CONSUMER" } });
    expect(await readIds()).toEqual([]);
  });
  it.each(["suspended", "deleted"])("does not expose Seller conversations for a %s user", async (state) => {
    await db.user.update({ where: { id: staffId }, data: state === "suspended" ? { status: "SUSPENDED" } : { deletedAt: new Date() } });
    expect(await readIds()).not.toContain(sellerTicketId);
  });
  it("keeps customer order tickets and their seller replies accessible without Seller membership", async () => {
    mocks.auth.mockResolvedValue({ user: { id: buyerId, role: "CONSUMER" } });
    expect(await readIds()).toEqual([customerTicketId]);
    expect(JSON.stringify(await (await GET()).json())).toContain("Customer-visible answer");
  });
  it("requires authentication", async () => {
    mocks.auth.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
  });
});
