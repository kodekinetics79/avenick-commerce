import { AuditAction, Prisma, db, type SupportPriority } from "../index";
import { lockSellerCommercialRows, lockUserCommerceRows, requireCurrentSellerActor } from "./checkout-invariants";
import { notifyUser } from "./notifications";

const CATEGORIES = ["ORDER", "DELIVERY", "PAYMENT", "PRODUCT", "ACCOUNT", "OTHER"] as const;
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
const OPEN: Array<"OPEN" | "IN_PROGRESS"> = ["OPEN", "IN_PROGRESS"];

function ticketNumber() {
  return `SUP-${new Date().getFullYear()}-${Date.now().toString(36).slice(-6).toUpperCase()}${Math.floor(100 + Math.random() * 900)}`;
}

/**
 * A buyer's order ticket may be read by the supplier of that order. When the
 * order has lines from more than one supplier it is for the platform team only.
 * Returns the attached tickets that fall under that rule. Applied when reading,
 * so tickets attached before the rule existed are covered too. A ticket a
 * supplier filed itself (it opens with the requester's SELLER message) is not a
 * buyer ticket.
 */
export async function listWithheldSupportTicketIds(
  scope: { sellerId: string } | { ticketIds: string[] },
  client: Pick<Prisma.TransactionClient, "$queryRaw"> = db,
): Promise<string[]> {
  if ("ticketIds" in scope && scope.ticketIds.length === 0) return [];
  const match = "sellerId" in scope
    ? Prisma.sql`t."sellerId" = ${scope.sellerId}`
    : Prisma.sql`t."sellerId" IS NOT NULL AND t."id" IN (${Prisma.join(scope.ticketIds)})`;
  const rows = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT t."id" FROM "SupportTicket" t
    JOIN "Order" o ON o."orderNumber" = t."orderRef"
    JOIN "OrderItem" i ON i."orderId" = o."id"
    WHERE ${match}
      AND NOT EXISTS (SELECT 1 FROM "SupportMessage" m
        WHERE m."ticketId" = t."id" AND m."authorId" = t."userId" AND m."authorRole" = 'SELLER')
    GROUP BY t."id"
    HAVING COUNT(DISTINCT i."sellerId") > 1`);
  return rows.map((row) => row.id);
}

/**
 * The seller portal's support boundary. Every ticket belongs to the seller
 * organization; an employee's identity is the actor, not the tenant. No user
 * record is joined: a buyer's name, email and phone never reach the seller.
 */
export async function listSellerSupportTickets(sellerId: string, limit = 50) {
  const where = { sellerId, id: { notIn: await listWithheldSupportTicketIds({ sellerId }) } };
  const [tickets, total, open] = await Promise.all([
    db.supportTicket.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      take: Math.min(Math.max(limit, 1), 100),
      include: {
        replies: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20, select: { id: true, authorRole: true, body: true, createdAt: true } },
        _count: { select: { replies: true } },
      },
    }),
    db.supportTicket.count({ where }),
    db.supportTicket.count({ where: { ...where, status: { in: OPEN } } }),
  ]);
  const sellerMessages = await db.supportMessage.findMany({
    where: { ticketId: { in: tickets.map((ticket) => ticket.id) }, authorRole: "SELLER" },
    select: { ticketId: true, authorId: true },
  });
  const filedBySeller = new Set(sellerMessages.map((m) => `${m.ticketId}:${m.authorId}`));
  return {
    tickets: tickets.map(({ _count, replies, ...ticket }) => ({
      ...ticket,
      replies: replies.reverse(),
      replyTotal: _count.replies,
      fromBuyer: !filedBySeller.has(`${ticket.id}:${ticket.userId}`),
    })),
    total, open,
  };
}

export async function createSellerSupportTicket(input: {
  sellerId: string;
  actorId: string;
  subject: string;
  description: string;
  category?: string;
  priority?: string;
  orderRef?: string | null;
}) {
  const subject = input.subject.trim();
  const description = input.description.trim();
  if (!subject || subject.length > 200) throw new Error("Subject must be between 1 and 200 characters");
  if (!description || description.length > 5000) throw new Error("Description must be between 1 and 5000 characters");
  const category = (CATEGORIES.includes(input.category as typeof CATEGORIES[number]) ? input.category : "OTHER")!;
  const priority: SupportPriority = (PRIORITIES.includes(input.priority as typeof PRIORITIES[number]) ? input.priority : "NORMAL") as SupportPriority;
  const orderRef = input.orderRef?.trim() || null;

  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, "support.manage");
    await lockSellerCommercialRows(tx, [input.sellerId]);
    if (orderRef) {
      const order = await tx.order.findFirst({
        where: { orderNumber: orderRef, items: { some: { sellerId: input.sellerId } } },
        select: { id: true },
      });
      if (!order) throw new Error("The order reference is not associated with this seller");
    }
    const ticket = await tx.supportTicket.create({
      data: {
        ticketNumber: ticketNumber(),
        sellerId: input.sellerId,
        userId: input.actorId,
        subject,
        description,
        category,
        priority,
        orderRef,
        replies: { create: { authorId: input.actorId, authorRole: "SELLER", body: description } },
      },
      include: { replies: true },
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: input.sellerId,
        entityType: "SupportTicket",
        entityId: ticket.id,
        action: AuditAction.CREATE,
        after: { subject, category, priority, orderRef, status: "OPEN" },
      },
    });
    return ticket;
  });
}

export async function replyToSellerSupportTicket(input: {
  sellerId: string;
  actorId: string;
  ticketId: string;
  body: string;
}) {
  const body = input.body.trim();
  if (!body || body.length > 5000) throw new Error("Reply must be between 1 and 5000 characters");
  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, "support.manage");
    await lockSellerCommercialRows(tx, [input.sellerId]);
    // Share PostgreSQL's row fence with platform status UPDATEs. Read status
    // only after a concurrent close has committed; never reopen from stale data.
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "SupportTicket"
      WHERE "id" = ${input.ticketId} AND "sellerId" = ${input.sellerId} FOR UPDATE`);
    const ticket = await tx.supportTicket.findFirst({ where: { id: input.ticketId, sellerId: input.sellerId } });
    const withheld = await listWithheldSupportTicketIds({ ticketIds: [input.ticketId] }, tx);
    if (!ticket || withheld.length > 0) throw new Error("Support ticket not found");
    if (ticket.status === "CLOSED") throw new Error("Closed tickets cannot receive replies");
    const message = await tx.supportMessage.create({
      data: { ticketId: ticket.id, authorId: input.actorId, authorRole: "SELLER", body },
    });
    await tx.supportTicket.update({ where: { id: ticket.id }, data: { status: ticket.status === "RESOLVED" ? "OPEN" : ticket.status, updatedAt: new Date() } });
    // Colleagues share the store's own tickets in the workspace; only a customer needs telling.
    await notifyTicketOwner(tx, ticket, input.actorId, { customerTicketsOnly: true });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: input.sellerId,
        entityType: "SupportTicket",
        entityId: ticket.id,
        action: AuditAction.UPDATE,
        after: { replyId: message.id, status: ticket.status === "RESOLVED" ? "OPEN" : ticket.status },
      },
    });
    return message;
  });
}

/**
 * Tell the person who raised a ticket that someone else has answered it. A store
 * ticket (opened with their own SELLER reply) is tagged with the seller so the
 * notice stays in that workspace.
 */
export async function notifyTicketOwner(
  tx: Prisma.TransactionClient,
  ticket: { id: string; userId: string; sellerId: string | null; ticketNumber: string },
  authorId: string,
  options: { customerTicketsOnly?: boolean } = {},
): Promise<void> {
  if (ticket.userId === authorId) return;
  const owner = await tx.user.findFirst({ where: { id: ticket.userId, deletedAt: null }, select: { id: true } });
  if (!owner) return;
  const storeRecord = ticket.sellerId
    && (await tx.supportMessage.findFirst({
      where: { ticketId: ticket.id, authorId: ticket.userId, authorRole: "SELLER" },
      select: { id: true },
    }));
  if (storeRecord && options.customerTicketsOnly) return;
  await notifyUser(tx, {
    userId: owner.id,
    type: "SYSTEM",
    titleEn: `New reply on ticket ${ticket.ticketNumber}`,
    titleAr: `رد جديد على التذكرة ${ticket.ticketNumber}`,
    bodyEn: "Open the ticket to read the reply.",
    bodyAr: "افتح التذكرة لقراءة الرد.",
    data: storeRecord ? { ticketId: ticket.id, sellerId: ticket.sellerId! } : { ticketId: ticket.id },
  });
}

/** Independent pages keep older open requests reachable when newer tickets close. */
export async function getAdminSupportQueue(page = 1, settledPage = 1) {
  const limit = 25;
  const offset = (value: number) => (Math.max(1, Math.min(10000, Number.isFinite(value) ? Math.floor(value) : 1)) - 1) * limit;
  const include = { user: { select: { firstName: true, lastName: true, email: true } } } as const;
  const orderBy = [{ createdAt: "desc" }, { id: "desc" }] as const;
  const [live, settled, counts] = await Promise.all([
    db.supportTicket.findMany({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } }, orderBy: [...orderBy], skip: offset(page), take: limit, include }),
    db.supportTicket.findMany({ where: { status: { in: ["RESOLVED", "CLOSED"] } }, orderBy: [...orderBy], skip: offset(settledPage), take: limit, include }),
    db.supportTicket.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  return { live, settled, counts, limit };
}

// ── The buyer's side ─────────────────────────────────────────────────────────

/** A refusal the requester is meant to read; anything else stays in the server log. */
export class SupportRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupportRefusal";
  }
}

/**
 * The tickets a person may see in the storefront. A seller organisation ticket
 * opens with the requester's own SELLER reply and stays the store's record: it
 * is shown only while they still hold support access there.
 */
export function buyerSupportTicketWhere(userId: string): Prisma.SupportTicketWhereInput {
  return {
    userId,
    OR: [
      { replies: { none: { authorId: userId, authorRole: "SELLER" } } },
      {
        user: { status: "ACTIVE", deletedAt: null },
        seller: {
          status: "ACTIVE",
          deletedAt: null,
          OR: [
            { userId, user: { role: "SELLER_OWNER" } },
            { sellerMemberships: { some: {
              userId,
              isActive: true,
              permissions: { hasSome: ["support.view", "*"] },
              user: { role: "SELLER_STAFF" },
            } } },
          ],
        },
      },
    ],
  };
}

export async function getBuyerSupportTicket(ticketId: string, userId: string) {
  const ticket = await db.supportTicket.findFirst({
    where: { id: ticketId, ...buyerSupportTicketWhere(userId) },
    include: {
      replies: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, authorId: true, authorRole: true, body: true, createdAt: true },
      },
    },
  });
  if (!ticket) return null;
  const storeRecord = ticket.replies.some((reply) => reply.authorRole === "SELLER" && reply.authorId === userId);
  return {
    ...ticket,
    replies: ticket.replies.map(({ authorId: _author, ...reply }) => reply),
    storeRecord,
    canReply: !storeRecord && ticket.status !== "CLOSED",
  };
}

/**
 * The requester's reply on their own ticket. A seller organisation ticket is
 * answered from the seller workspace, so it is refused here: a CUSTOMER message
 * on it would put a person's words into the store's record.
 */
export async function replyToBuyerSupportTicket(input: { userId: string; ticketId: string; body: string }) {
  const body = input.body.trim();
  if (!body || body.length > 5000) throw new SupportRefusal("Reply must be between 1 and 5000 characters");
  return db.$transaction(async (tx) => {
    await lockUserCommerceRows(tx, [input.userId]);
    const user = await tx.user.findFirst({
      where: { id: input.userId, status: "ACTIVE", deletedAt: null },
      select: { id: true },
    });
    if (!user) throw new SupportRefusal("Your account cannot reply to tickets");
    // Same row fence as the seller and platform replies: a concurrent close
    // commits first and is then seen here.
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "SupportTicket"
      WHERE "id" = ${input.ticketId} AND "userId" = ${input.userId} FOR UPDATE`);
    const ticket = await tx.supportTicket.findFirst({
      where: {
        id: input.ticketId,
        userId: input.userId,
        replies: { none: { authorId: input.userId, authorRole: "SELLER" } },
      },
      select: { id: true, sellerId: true, status: true },
    });
    if (!ticket) throw new SupportRefusal("Support ticket not found");
    if (ticket.status === "CLOSED") throw new SupportRefusal("Closed tickets cannot receive replies");
    const status = ticket.status === "RESOLVED" ? "OPEN" : ticket.status;
    const message = await tx.supportMessage.create({
      data: { ticketId: ticket.id, authorId: input.userId, authorRole: "CUSTOMER", body },
    });
    await tx.supportTicket.update({ where: { id: ticket.id }, data: { status, updatedAt: new Date() } });
    await tx.auditLog.create({
      data: {
        actorId: input.userId,
        sellerId: ticket.sellerId,
        entityType: "SupportTicket",
        entityId: ticket.id,
        action: AuditAction.UPDATE,
        after: { replyId: message.id, status },
      },
    });
    return message;
  });
}
