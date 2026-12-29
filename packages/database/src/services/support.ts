import { AuditAction, Prisma, db, type SupportPriority } from "../index";
import { lockSellerCommercialRows, requireCurrentSellerActor } from "./checkout-invariants";

const CATEGORIES = ["ORDER", "DELIVERY", "PAYMENT", "PRODUCT", "ACCOUNT", "OTHER"] as const;
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
const OPEN: Array<"OPEN" | "IN_PROGRESS"> = ["OPEN", "IN_PROGRESS"];

function ticketNumber() {
  return `SUP-${new Date().getFullYear()}-${Date.now().toString(36).slice(-6).toUpperCase()}${Math.floor(100 + Math.random() * 900)}`;
}

/**
 * The seller portal's support boundary. Every ticket belongs to the seller
 * organization; an employee's identity is the actor, not the tenant.
 */
export async function listSellerSupportTickets(sellerId: string, limit = 50) {
  const [tickets, total, open] = await Promise.all([
    db.supportTicket.findMany({
      where: { sellerId },
      orderBy: { updatedAt: "desc" },
      take: Math.min(Math.max(limit, 1), 100),
      include: {
        // A buyer's order ticket is linked to the seller too: name only, no email.
        user: { select: { firstName: true, lastName: true } },
        replies: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20, include: { author: { select: { firstName: true, lastName: true, role: true } } } },
        _count: { select: { replies: true } },
      },
    }),
    db.supportTicket.count({ where: { sellerId } }),
    db.supportTicket.count({ where: { sellerId, status: { in: OPEN } } }),
  ]);
  return {
    tickets: tickets.map(({ _count, replies, ...ticket }) => ({
      ...ticket, replies: replies.reverse(), replyTotal: _count.replies,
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
    if (!ticket) throw new Error("Support ticket not found");
    if (ticket.status === "CLOSED") throw new Error("Closed tickets cannot receive replies");
    const message = await tx.supportMessage.create({
      data: { ticketId: ticket.id, authorId: input.actorId, authorRole: "SELLER", body },
    });
    await tx.supportTicket.update({ where: { id: ticket.id }, data: { status: ticket.status === "RESOLVED" ? "OPEN" : ticket.status, updatedAt: new Date() } });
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
