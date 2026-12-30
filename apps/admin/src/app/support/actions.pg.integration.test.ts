import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db, Prisma, createSellerSupportTicket } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.session }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
import { replyToSupportTicket, setTicketStatus } from "./actions";

const run = integrationSuite();
const stamp = `task9-admin-support-${Date.now()}`;
let ownerId = "", adminId = "", otherAdminId = "", sellerId = "";
const form = () => { const data = new FormData(); data.set("body", "Platform answer"); return data; };
const ticket = () => createSellerSupportTicket({ sellerId, actorId: ownerId, subject: "Seller request", description: "Seller opening" });

run("admin replies to Seller support conversations", () => {
  beforeAll(async () => {
    const users = await Promise.all(["owner", "admin", "other-admin"].map((name) => db.user.create({ data: {
      email: `${stamp}-${name}@example.test`, firstName: name, lastName: "Support", status: "ACTIVE", role: name === "owner" ? "SELLER_OWNER" : "ADMIN",
    } })));
    [ownerId, adminId, otherAdminId] = users.map((user) => user.id) as [string, string, string];
    sellerId = (await db.sellerProfile.create({ data: { userId: ownerId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } })).id;
  });
  beforeEach(async () => {
    mocks.session.mockResolvedValue({ userId: adminId, role: "ADMIN" });
    await db.user.update({ where: { id: adminId }, data: { status: "ACTIVE" } });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    const ids = [ownerId, adminId, otherAdminId].filter(Boolean);
    await db.supportTicket.deleteMany({ where: { userId: ownerId } });
    await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await db.notification.deleteMany({ where: { userId: { in: ids } } });
    await db.sellerProfile.deleteMany({ where: { userId: ownerId } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  });
  it("does not reopen or append a reply when another admin's close commits first", async () => {
    const target = await ticket();
    let release!: () => void;
    let locked!: (pid: number) => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const closedInTransaction = new Promise<number>((resolve) => { locked = resolve; });
    const transaction = db.$transaction.bind(db);
    // Run the actual close action and transaction, pausing only before COMMIT.
    // Different admins avoid serializing on the actor fence instead of the ticket.
    const spy = vi.spyOn(db, "$transaction").mockImplementationOnce(((callback: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      transaction(async (tx) => {
        const result = await callback(tx);
        const [backend] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
        locked(backend!.pid);
        await hold;
        return result;
      }, { timeout: 15000 })) as typeof db.$transaction);
    const closing = setTicketStatus(target.id, "CLOSED");
    let replying: Promise<unknown> | undefined;
    try {
      const pid = await closedInTransaction;
      mocks.session.mockResolvedValue({ userId: otherAdminId, role: "ADMIN" });
      replying = replyToSupportTicket(target.id, form()).catch((error: unknown) => error);
      let blocked = false;
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const waiters = await db.$queryRaw<Array<{ pid: number }>>`SELECT pid FROM pg_stat_activity WHERE ${pid} = ANY(pg_blocking_pids(pid))`;
        if (waiters.length) { blocked = true; break; }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(blocked, "reply must actually wait on the closing transaction").toBe(true);
    } finally {
      release();
      await closing;
      spy.mockRestore();
    }
    const result = await replying;
    expect.soft(String(result)).toContain("Support ticket is not open");
    expect.soft((await db.supportTicket.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("CLOSED");
    expect.soft(await db.supportMessage.count({ where: { ticketId: target.id } })).toBe(1);
    expect.soft(await db.auditLog.count({ where: { entityId: target.id, action: "UPDATE" } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: target.id, action: "STATUS_CHANGE" } })).toBe(1);
  }, 20000);
  it("records the actual prior status when a close waits for an admin reply", async () => {
    const target = await ticket();
    let release!: () => void;
    let locked!: (pid: number) => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const repliedInTransaction = new Promise<number>((resolve) => { locked = resolve; });
    const transaction = db.$transaction.bind(db);
    const spy = vi.spyOn(db, "$transaction").mockImplementationOnce(((callback: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      transaction(async (tx) => {
        const result = await callback(tx);
        const [backend] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
        locked(backend!.pid);
        await hold;
        return result;
      }, { timeout: 15000 })) as typeof db.$transaction);
    const replying = replyToSupportTicket(target.id, form()).catch((error: unknown) => error);
    let closing: Promise<void> | undefined;
    try {
      const pid = await repliedInTransaction;
      mocks.session.mockResolvedValue({ userId: otherAdminId, role: "ADMIN" });
      closing = setTicketStatus(target.id, "CLOSED");
      let blocked = false;
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const waiters = await db.$queryRaw<Array<{ pid: number }>>`SELECT pid FROM pg_stat_activity WHERE ${pid} = ANY(pg_blocking_pids(pid))`;
        if (waiters.length) { blocked = true; break; }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(blocked, "close must actually wait on the reply transaction").toBe(true);
    } finally {
      release();
      await replying;
      spy.mockRestore();
    }
    await closing;
    expect((await db.supportTicket.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("CLOSED");
    expect(await db.supportMessage.count({ where: { ticketId: target.id } })).toBe(2);
    expect(await db.auditLog.findFirst({ where: { entityId: target.id, action: "STATUS_CHANGE" } })).toMatchObject({
      before: { status: "IN_PROGRESS" }, after: { status: "CLOSED" },
    });
  }, 20000);
  it("persists an ordinary reply, then closes without losing the message or audit", async () => {
    const target = await ticket();
    await expect(replyToSupportTicket(target.id, form())).rejects.toThrow(`REDIRECT:/support/${target.id}?reply=recorded`);
    expect((await db.supportTicket.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("IN_PROGRESS");
    await setTicketStatus(target.id, "CLOSED");
    expect((await db.supportTicket.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("CLOSED");
    expect(await db.supportMessage.count({ where: { ticketId: target.id } })).toBe(2);
    expect(await db.auditLog.count({ where: { entityId: target.id } })).toBe(3);
  });
  it("tells the ticket owner about the reply, keeping a store ticket in the seller workspace", async () => {
    const store = await ticket();
    const personal = await db.supportTicket.create({
      data: { ticketNumber: `${stamp}-P`, userId: ownerId, subject: "Personal question", description: "Help" },
    });
    for (const target of [store, personal]) {
      await expect(replyToSupportTicket(target.id, form())).rejects.toThrow("?reply=recorded");
    }
    const notices = await db.notification.findMany({ where: { userId: ownerId } });
    const dataFor = (ticketId: string) => notices.filter((n) => (n.data as { ticketId: string }).ticketId === ticketId).map((n) => n.data);
    expect(dataFor(store.id)).toEqual([{ ticketId: store.id, sellerId }]);
    expect(dataFor(personal.id)).toEqual([{ ticketId: personal.id }]);
    expect(JSON.stringify(notices)).not.toContain("Platform answer");
  });
  it("refuses stale admin authority and already closed tickets without writes", async () => {
    const target = await ticket();
    await db.user.update({ where: { id: adminId }, data: { status: "SUSPENDED" } });
    await expect(replyToSupportTicket(target.id, form())).rejects.toThrow("Current admin authority is required");
    await db.user.update({ where: { id: adminId }, data: { status: "ACTIVE" } });
    await setTicketStatus(target.id, "CLOSED");
    await expect(replyToSupportTicket(target.id, form())).rejects.toThrow("Support ticket is not open");
    expect(await db.supportMessage.count({ where: { ticketId: target.id } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityId: target.id } })).toBe(2);
  });
});
