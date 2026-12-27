import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { createSellerSupportTicket, listSellerSupportTickets, replyToSellerSupportTicket } from "../services/support";
import { getSupportTicket } from "../services/workflow";

const run = integrationSuite();
const stamp = `task5-${Date.now()}`;
let ownerId = "", staffId = "", otherOwnerId = "", sellerId = "", otherSellerId = "";
run("Task 5 seller support persistence", () => {
  beforeAll(async () => {
    const users = await Promise.all(["owner", "staff", "other"].map((name) => db.user.create({ data: {
      email: `${stamp}-${name}@example.test`, firstName: name, lastName: "Support",
      role: name === "staff" ? "SELLER_STAFF" : "SELLER_OWNER", status: "ACTIVE",
    } })));
    [ownerId, staffId, otherOwnerId] = users.map((user) => user.id) as [string, string, string];
    const sellers = await Promise.all([ownerId, otherOwnerId].map((userId, i) => db.sellerProfile.create({ data: {
      userId, businessNameEn: `${stamp}-${i}`, crNumber: `${stamp}-${i}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE",
    } })));
    [sellerId, otherSellerId] = sellers.map((seller) => seller.id) as [string, string];
    await db.sellerMembership.create({ data: { userId: staffId, sellerId, isActive: true, permissions: ["support.manage", "support.view"] } });
  });
  afterAll(async () => {
    const ids = [ownerId, staffId, otherOwnerId].filter(Boolean);
    await db.supportTicket.deleteMany({ where: { userId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await db.sellerMembership.deleteMany({ where: { userId: { in: ids } } });
    await db.sellerProfile.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  });
  const create = (subject: string) => createSellerSupportTicket({ sellerId, actorId: staffId, subject, description: "Original request" });

  it("shows the latest support replies chronologically with the full reply count", async () => {
    const ticket = await create("Long conversation");
    await db.supportMessage.createMany({ data: Array.from({ length: 25 }, (_, index) => ({
      ticketId: ticket.id, authorId: ownerId, authorRole: "PLATFORM" as const,
      body: `Reply ${index + 1}`, createdAt: new Date(Date.now() + (index + 1) * 1000),
    })) });
    const result = await listSellerSupportTickets(sellerId);
    const listed = result.tickets.find((row) => row.id === ticket.id)!;
    expect(listed.replies.map((reply) => reply.body)).toEqual(Array.from({ length: 20 }, (_, i) => `Reply ${i + 6}`));
    expect(listed).toHaveProperty("replyTotal", 26);
  });

  it("keeps staff tickets organization-scoped and shares persisted replies with admin", async () => {
    const ticket = await create("Organization ownership");
    expect((await listSellerSupportTickets(otherSellerId)).tickets).toHaveLength(0);
    await expect(replyToSellerSupportTicket({ sellerId: otherSellerId, actorId: otherOwnerId, ticketId: ticket.id, body: "Foreign" })).rejects.toThrow("not found");
    await expect(replyToSellerSupportTicket({ sellerId, actorId: otherOwnerId, ticketId: ticket.id, body: "Wrong actor" })).rejects.toThrow(/seller/i);
    const reply = await replyToSellerSupportTicket({ sellerId, actorId: ownerId, ticketId: ticket.id, body: "Owner follows up" });
    expect((await getSupportTicket(ticket.id))?.replies.some((row) => row.id === reply.id)).toBe(true);
    expect(await db.auditLog.count({ where: { entityId: ticket.id } })).toBe(2);
    await db.sellerMembership.update({ where: { userId: staffId }, data: { permissions: ["support.view"] } });
    await expect(create("Denied")).rejects.toThrow(/permission/);
    await expect(replyToSellerSupportTicket({ sellerId, actorId: staffId, ticketId: ticket.id, body: "Denied" })).rejects.toThrow(/permission/);
    await db.sellerMembership.update({ where: { userId: staffId }, data: { permissions: ["support.manage", "support.view"] } });
  });

  it("does not overwrite a concurrent platform closure or persist a reply after it", async () => {
    const ticket = await create("Close race");
    let reply!: Promise<{ ok: boolean; error?: unknown }>;
    await db.$transaction(async (tx) => {
      // Model the admin's real UPDATE row lock; the seller must wait for it.
      await tx.supportTicket.update({ where: { id: ticket.id }, data: { status: "CLOSED" } });
      const [backend] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      reply = replyToSellerSupportTicket({ sellerId, actorId: ownerId, ticketId: ticket.id, body: "Racing reply" })
        .then(() => ({ ok: true }), (error: unknown) => ({ ok: false, error }));
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const blocked = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pid FROM pg_stat_activity WHERE ${backend!.pid} = ANY(pg_blocking_pids(pid))`;
        if (blocked.length) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error("Seller never blocked on the platform ticket update");
    });
    const result = await reply;
    expect(result.ok).toBe(false);
    expect(String(result.error)).toContain("Closed tickets");
    expect(await db.supportMessage.count({ where: { ticketId: ticket.id } })).toBe(1);
    expect((await db.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status).toBe("CLOSED");
    expect(await db.auditLog.count({ where: { entityId: ticket.id } })).toBe(1);
  });
});
