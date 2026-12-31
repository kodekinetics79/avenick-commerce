import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import {
  getBuyerThread,
  getBuyerThreadStart,
  listBuyerThreads,
  markBuyerThreadRead,
  MessagingRefusal,
  replyToThread,
  replyToThreadAsBuyer,
  startBuyerThread,
} from "../services/messaging";
import {
  countUnreadNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationHref,
  notifyUser,
} from "../services/notifications";
import { getBuyerSupportTicket, replyToBuyerSupportTicket, replyToSellerSupportTicket, SupportRefusal } from "../services/support";

const run = integrationSuite();
const stamp = `bc-${Date.now()}-${Math.floor(Math.random() * 100000)}`;

let ownerId = "", staffId = "", viewerId = "", buyerId = "", strangerId = "", colleagueId = "";
let sellerId = "", closedSellerId = "", companyId = "";
let personalOrderId = "", companyOrderId = "";
let categoryId = "";
const productBySeller = new Map<string, string>();
const userIds: string[] = [];

async function user(name: string, role: "CONSUMER" | "SELLER_OWNER" | "SELLER_STAFF" | "COMPANY_BUYER") {
  const row = await db.user.create({
    data: { email: `${stamp}-${name}@test.invalid`, firstName: name, lastName: "Comms", role, status: "ACTIVE" },
  });
  userIds.push(row.id);
  return row.id;
}

async function order(data: { userId: string; sellerId: string; companyId?: string }) {
  const n = `${stamp}-${Math.floor(Math.random() * 1000000)}`;
  const row = await db.order.create({
    data: {
      orderNumber: n,
      userId: data.userId,
      companyId: data.companyId ?? null,
      type: data.companyId ? "B2B" : "B2C",
      subtotal: 10,
      vatAmount: 0,
      total: 10,
      currency: "AED",
      shippingAddress: {},
      items: { create: { sellerId: data.sellerId, productId: productBySeller.get(data.sellerId)!, total: 10, sku: n, nameEn: "Item", nameAr: "Item", quantity: 1, unitPrice: 10, vatAmount: 0 } },
    },
  });
  return row.id;
}

const threadNotices = (userId: string, threadId: string) =>
  db.notification.findMany({ where: { userId, data: { path: ["threadId"], equals: threadId } } });

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  ownerId = await user("owner", "SELLER_OWNER");
  staffId = await user("staff", "SELLER_STAFF");
  viewerId = await user("viewer", "SELLER_STAFF");
  buyerId = await user("buyer", "COMPANY_BUYER");
  strangerId = await user("stranger", "CONSUMER");
  colleagueId = await user("colleague", "COMPANY_BUYER");
  const closedOwnerId = await user("closed-owner", "SELLER_OWNER");

  const seller = (userId: string, suffix: string, status: "ACTIVE" | "SUSPENDED") =>
    db.sellerProfile.create({
      data: { userId, businessNameEn: `Comms seller ${suffix} ${stamp}`, crNumber: `${suffix}-${stamp}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status },
    });
  sellerId = (await seller(ownerId, "A", "ACTIVE")).id;
  closedSellerId = (await seller(closedOwnerId, "B", "SUSPENDED")).id;
  await db.sellerMembership.create({ data: { userId: staffId, sellerId, isActive: true, permissions: ["rfqs.view"] } });
  await db.sellerMembership.create({ data: { userId: viewerId, sellerId, isActive: true, permissions: ["orders.view"] } });

  categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
  for (const id of [sellerId, closedSellerId]) {
    const product = await db.product.create({
      data: { sellerId: id, categoryId, sku: `${stamp}-${id}`, slug: `${stamp}-${id}`, nameEn: `Widget ${stamp}`, nameAr: "Widget", status: "ACTIVE" },
    });
    productBySeller.set(id, product.id);
  }

  companyId = (await db.company.create({
    data: { nameEn: `Comms co ${stamp}`, crNumber: `CO-${stamp}`, country: "AE", city: "Dubai", status: "ACTIVE", industry: "INDUSTRIAL_SUPPLIES", size: "MICRO" },
  })).id;
  for (const id of [buyerId, colleagueId]) {
    await db.companyMember.create({ data: { userId: id, companyId, role: "COMPANY_BUYER", isActive: true } });
  }
  personalOrderId = await order({ userId: buyerId, sellerId });
  companyOrderId = await order({ userId: colleagueId, sellerId, companyId });
});

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  const sellerIds = [sellerId, closedSellerId];
  await db.message.deleteMany({ where: { senderId: { in: userIds } } });
  await db.messageThread.deleteMany({ where: { sellerId: { in: sellerIds } } });
  await db.supportTicket.deleteMany({ where: { userId: { in: userIds } } });
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.notification.deleteMany({ where: { userId: { in: userIds } } });
  await db.orderItem.deleteMany({ where: { sellerId: { in: sellerIds } } });
  await db.order.deleteMany({ where: { userId: { in: userIds } } });
  await db.product.deleteMany({ where: { sellerId: { in: sellerIds } } });
  await db.category.deleteMany({ where: { id: categoryId } });
  await db.companyMember.deleteMany({ where: { userId: { in: userIds } } });
  await db.company.deleteMany({ where: { id: companyId } });
  await db.sellerProfile.deleteMany({ where: { id: { in: sellerIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

run("buyer to seller messaging", () => {
  it("creates a thread, notifies only the members who can read the inbox, and audits without the body", async () => {
    const { thread, message } = await startBuyerThread({ buyerId, sellerId, body: "  Do you stock <b>this</b>?  " });

    expect(thread).toMatchObject({ buyerId, sellerId, orderId: null, subject: null, isOpen: true });
    expect(message).toMatchObject({ threadId: thread.id, senderId: buyerId, senderType: "BUYER", body: "Do you stock <b>this</b>?" });
    for (const id of [ownerId, staffId]) {
      const notices = await threadNotices(id, thread.id);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ type: "MESSAGE", data: { threadId: thread.id, sellerId } });
      expect(JSON.stringify(notices[0])).not.toContain("Do you stock");
    }
    expect(await threadNotices(viewerId, thread.id)).toHaveLength(0);
    const audit = await db.auditLog.findMany({ where: { entityType: "Message", entityId: message.id } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]!.after)).not.toContain("Do you stock");

    // The same conversation is continued, not duplicated.
    const again = await startBuyerThread({ buyerId, sellerId, body: "Also the blue one?" });
    expect(again.thread.id).toBe(thread.id);
  });

  it("opens one thread per order, for a personal order and a colleague's company order", async () => {
    const own = await startBuyerThread({ buyerId, sellerId, orderId: personalOrderId, body: "Where is it?" });
    const company = await startBuyerThread({ buyerId, sellerId, orderId: companyOrderId, body: "Company order question" });
    expect(own.thread.orderId).toBe(personalOrderId);
    expect(company.thread.orderId).toBe(companyOrderId);
    expect(company.thread.subject).toMatch(/^Order /);
    expect(company.thread.id).not.toBe(own.thread.id);
  });

  it("names the thread after the seller's product, never after another seller's", async () => {
    const own = await startBuyerThread({ buyerId, sellerId, productId: productBySeller.get(sellerId)!, body: "Is it in stock?" });
    expect(own.thread.subject).toBe(`Widget ${stamp}`);
    await expect(startBuyerThread({ buyerId, sellerId, productId: productBySeller.get(closedSellerId)!, body: "x" }))
      .rejects.toThrow("Product not found");
  });

  it("refuses an order the buyer cannot read, and a closed seller the buyer never ordered from", async () => {
    await expect(startBuyerThread({ buyerId: strangerId, sellerId, orderId: personalOrderId, body: "x" }))
      .rejects.toThrow("Order not found");
    await expect(startBuyerThread({ buyerId: strangerId, sellerId: closedSellerId, body: "x" }))
      .rejects.toThrow("This seller is not available");
    expect(await getBuyerThreadStart({ buyerId: strangerId, sellerId: closedSellerId })).toBeNull();
    await order({ userId: strangerId, sellerId: closedSellerId });
    await expect(startBuyerThread({ buyerId: strangerId, sellerId: closedSellerId, body: "x" })).resolves.toBeDefined();
  });

  it("refuses an empty or oversized body and an inactive account", async () => {
    await expect(startBuyerThread({ buyerId, sellerId, body: "   " })).rejects.toThrow(MessagingRefusal);
    await expect(startBuyerThread({ buyerId, sellerId, body: "x".repeat(4001) })).rejects.toThrow("4000");
    const suspended = await user("suspended", "CONSUMER");
    await db.user.update({ where: { id: suspended }, data: { status: "SUSPENDED" } });
    await expect(startBuyerThread({ buyerId: suspended, sellerId, body: "x" })).rejects.toThrow(MessagingRefusal);
  });

  it("shows the thread to its buyer only, with unread seller replies", async () => {
    const { thread } = await startBuyerThread({ buyerId, sellerId, orderId: personalOrderId, body: "Thread view" });
    const reply = await replyToThread({ threadId: thread.id, sellerId, actorId: staffId, body: "Shipping today" });

    expect((await threadNotices(buyerId, thread.id)).map((n) => n.data)).toEqual([{ threadId: thread.id }]);
    expect(reply.message.senderType).toBe("SELLER");
    const inbox = await listBuyerThreads(buyerId);
    expect(inbox.find((row) => row.id === thread.id)).toMatchObject({ unreadCount: 1 });
    const view = await getBuyerThread(thread.id, buyerId);
    expect(view?.messages.at(-1)).toMatchObject({ senderType: "SELLER", body: "Shipping today" });
    // Staff names are not the buyer's business.
    expect(JSON.stringify(view)).not.toContain(staffId);

    expect(await markBuyerThreadRead(thread.id, buyerId)).toBe(1);
    expect((await listBuyerThreads(buyerId)).find((row) => row.id === thread.id)).toMatchObject({ unreadCount: 0 });

    expect(await getBuyerThread(thread.id, strangerId)).toBeNull();
    expect((await listBuyerThreads(strangerId)).map((row) => row.id)).not.toContain(thread.id);
    await expect(replyToThreadAsBuyer({ threadId: thread.id, buyerId: strangerId, body: "intrude" }))
      .rejects.toThrow("Thread not found");
    await expect(markBuyerThreadRead(thread.id, strangerId)).rejects.toThrow("Thread not found");
  });

  it("lets the buyer reply, marking the seller read, and refuses a closed thread", async () => {
    const { thread } = await startBuyerThread({ buyerId, sellerId, body: "Reply flow" });
    await replyToThread({ threadId: thread.id, sellerId, actorId: ownerId, body: "Yes" });
    await replyToThreadAsBuyer({ threadId: thread.id, buyerId, body: "Thanks" });
    expect(await db.message.count({ where: { threadId: thread.id, senderType: "SELLER", isRead: false } })).toBe(0);
    await db.messageThread.update({ where: { id: thread.id }, data: { isOpen: false } });
    await expect(replyToThreadAsBuyer({ threadId: thread.id, buyerId, body: "again" })).rejects.toThrow("closed");
  });

  it("hides a company order thread once the buyer leaves the company", async () => {
    const { thread } = await startBuyerThread({ buyerId: colleagueId, sellerId, orderId: companyOrderId, body: "Mine for now" });
    await db.companyMember.update({ where: { userId: colleagueId }, data: { isActive: false } });
    expect(await getBuyerThread(thread.id, colleagueId)).toBeNull();
    await expect(replyToThreadAsBuyer({ threadId: thread.id, buyerId: colleagueId, body: "x" })).rejects.toThrow("Thread not found");
    await db.companyMember.update({ where: { userId: colleagueId }, data: { isActive: true } });
  });
});

run("notifications", () => {
  it("lists, counts and marks read only the owner's rows", async () => {
    await db.notification.deleteMany({ where: { userId: { in: [buyerId, strangerId] } } });
    for (const userId of [buyerId, buyerId, strangerId]) {
      await db.$transaction((tx) => notifyUser(tx, { userId, type: "SYSTEM", titleEn: "T", titleAr: "T", bodyEn: "B", bodyAr: "B" }));
    }
    const mine = await listNotifications(buyerId);
    expect(mine).toMatchObject({ total: 2, unread: 2, page: 1, pageCount: 1 });
    const theirs = (await listNotifications(strangerId)).items[0]!;
    expect(await markNotificationRead(buyerId, theirs.id)).toBe(false);
    expect(await countUnreadNotifications(strangerId)).toBe(1);
    expect(await markNotificationRead(buyerId, mine.items[0]!.id)).toBe(true);
    expect(await countUnreadNotifications(buyerId)).toBe(1);
    expect(await markAllNotificationsRead(buyerId)).toBe(1);
    expect(await countUnreadNotifications(buyerId)).toBe(0);
    expect(await countUnreadNotifications(strangerId)).toBe(1);
  });

  it("links an RFQ notice only for someone who can open that RFQ", async () => {
    const rfq = (data: { companyId?: string; suffix: string }) =>
      db.rFQRequest.create({
        data: { rfqNumber: `${stamp}-${data.suffix}`, buyerId: colleagueId, companyId: data.companyId ?? null, status: "QUOTED", currency: "AED" },
      });
    const personal = await rfq({ suffix: "P" });
    const company = await rfq({ suffix: "C", companyId });
    await db.notification.deleteMany({ where: { userId: { in: [colleagueId, strangerId] } } });
    for (const [userId, rfqId] of [[colleagueId, personal.id], [colleagueId, company.id], [strangerId, company.id]] as const) {
      await db.notification.create({ data: { userId, type: "RFQ", titleEn: rfqId, bodyEn: "B", data: { rfqId } } });
    }
    const hrefs = new Map((await listNotifications(colleagueId)).items.map((n) => [n.titleEn, n.href]));
    expect(hrefs.get(personal.id)).toBe(`/quotes/${personal.id}`);
    expect(hrefs.get(company.id)).toBe(`/b2b/rfq/${company.id}`);
    expect((await listNotifications(strangerId)).items[0]!.href).toBeNull();
    await db.rFQRequest.deleteMany({ where: { id: { in: [personal.id, company.id] } } });
  });

  it("builds links only from record ids, never from a URL in the data", () => {
    const none = new Map<string, string | null>();
    const id = "cabcdefgh1234";
    expect(notificationHref({ threadId: id }, none)).toBe(`/account/messages/${id}`);
    expect(notificationHref({ ticketId: id }, none)).toBe(`/support/${id}`);
    expect(notificationHref({ orderId: id }, none)).toBe(`/orders/${id}`);
    expect(notificationHref({ joinRequestId: id, companyId: id }, none)).toBe("/b2b/team");
    for (const hostile of [
      { url: "https://evil.example" }, { href: "//evil.example" }, { orderId: "//evil.example" },
      { orderId: "../admin" }, { threadId: `${id}?next=https://evil.example` }, "https://evil.example", null, [id],
    ]) expect(notificationHref(hostile, none), JSON.stringify(hostile)).toBeNull();
    // Seller-workspace and invitation notices have no storefront page.
    expect(notificationHref({ threadId: id, sellerId: id }, none)).toBeNull();
    expect(notificationHref({ rfqId: id, invitationId: id }, new Map([[id, null]]))).toBeNull();
  });
});

run("buyer support conversation", () => {
  const ticket = (status: "OPEN" | "RESOLVED" | "CLOSED" = "OPEN") =>
    db.supportTicket.create({
      data: { ticketNumber: `${stamp}-${Math.random().toString(36).slice(2, 8)}`, userId: buyerId, sellerId, subject: "Late", description: "Parcel is late", status },
    });

  it("stores the reply as the customer's, reopens a resolved ticket and audits it", async () => {
    const target = await ticket("RESOLVED");
    const message = await replyToBuyerSupportTicket({ userId: buyerId, ticketId: target.id, body: "  Still late  " });
    expect(message).toMatchObject({ authorId: buyerId, authorRole: "CUSTOMER", body: "Still late" });
    const view = await getBuyerSupportTicket(target.id, buyerId);
    expect(view).toMatchObject({ status: "OPEN" });
    expect(view?.replies.map((reply) => reply.body)).toEqual(["Still late"]);
    expect(view).toMatchObject({ canReply: true });
    expect(await db.auditLog.count({ where: { entityType: "SupportTicket", entityId: target.id, actorId: buyerId } })).toBe(1);
  });

  it("refuses a closed ticket, another person's ticket and an empty body", async () => {
    const closed = await ticket("CLOSED");
    await expect(replyToBuyerSupportTicket({ userId: buyerId, ticketId: closed.id, body: "hello" })).rejects.toThrow("Closed tickets");
    const open = await ticket();
    await expect(replyToBuyerSupportTicket({ userId: strangerId, ticketId: open.id, body: "hello" })).rejects.toThrow("Support ticket not found");
    expect(await getBuyerSupportTicket(open.id, strangerId)).toBeNull();
    await expect(replyToBuyerSupportTicket({ userId: buyerId, ticketId: open.id, body: "  " })).rejects.toThrow(SupportRefusal);
    expect(await db.supportMessage.count({ where: { ticketId: { in: [closed.id, open.id] } } })).toBe(0);
  });

  it("tells the buyer when the seller answers their ticket", async () => {
    const target = await ticket();
    await replyToSellerSupportTicket({ sellerId, actorId: ownerId, ticketId: target.id, body: "Courier chased" });
    const notices = await db.notification.findMany({ where: { userId: buyerId, data: { path: ["ticketId"], equals: target.id } } });
    expect(notices.map((n) => n.data)).toEqual([{ ticketId: target.id }]);
  });

  it("does not expose a seller organisation ticket to a requester who lost support access", async () => {
    const orgTicket = await db.supportTicket.create({
      data: {
        ticketNumber: `${stamp}-ORG`, userId: viewerId, sellerId, subject: "Payout", description: "Store record",
        replies: { create: { authorId: viewerId, authorRole: "SELLER", body: "Store record" } },
      },
    });
    expect(await getBuyerSupportTicket(orgTicket.id, viewerId)).toBeNull();
    await expect(replyToBuyerSupportTicket({ userId: viewerId, ticketId: orgTicket.id, body: "x" })).rejects.toThrow("Support ticket not found");
  });
});
