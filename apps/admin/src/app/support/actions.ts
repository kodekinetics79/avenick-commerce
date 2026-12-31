"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminSession } from "@/lib/auth";
import { db, Prisma, AuditAction, notifyTicketOwner, requireCurrentAdminActor } from "@avenick/database";

const STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"] as const;

export async function setTicketStatus(id: string, status: (typeof STATUSES)[number]) {
  const { userId } = await requireAdminSession();
  if (!STATUSES.includes(status)) return;

  await db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, userId);
    // Use the same row fence as Seller replies before reading state/auditing it.
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "SupportTicket" WHERE "id" = ${id} FOR UPDATE`);
    const target = await tx.supportTicket.findUnique({ where: { id }, select: { status: true, sellerId: true } });
    if (!target || target.status === status) return;
    await tx.supportTicket.update({ where: { id }, data: { status } });
    await tx.auditLog.create({
      data: {
        actorId: userId,
        sellerId: target.sellerId,
        entityType: "SupportTicket",
        entityId: id,
        action: AuditAction.STATUS_CHANGE,
        before: { status: target.status },
        after: { status },
      },
    });
  });
  revalidatePath("/support");
  revalidatePath(`/support/${id}`);
}

/**
 * Append a platform response to the same conversation the seller reads.
 *
 * This is intentionally a separate action from a status transition: changing
 * status is queue administration, while sending a reply is communication a
 * person may still be waiting for. Both are audited and both re-read the live
 * admin actor inside the transaction.
 */
export async function replyToSupportTicket(id: string, formData: FormData) {
  const { userId } = await requireAdminSession();
  const body = String(formData.get("body") ?? "").trim();
  if (!body || body.length > 5000) redirect(`/support/${id}?replyError=invalid`);

  await db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, userId);
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "SupportTicket" WHERE "id" = ${id} FOR UPDATE`);
    const ticket = await tx.supportTicket.findUnique({
      where: { id },
      select: { id: true, status: true, sellerId: true, userId: true, ticketNumber: true },
    });
    if (!ticket || ticket.status === "CLOSED") throw new Error("Support ticket is not open");
    await tx.supportMessage.create({
      data: { ticketId: ticket.id, authorId: userId, authorRole: "PLATFORM", body },
    });
    await tx.supportTicket.update({
      where: { id: ticket.id },
      data: { status: ticket.status === "OPEN" ? "IN_PROGRESS" : ticket.status, updatedAt: new Date() },
    });
    await notifyTicketOwner(tx, ticket, userId);
    await tx.auditLog.create({
      data: {
        actorId: userId,
        sellerId: ticket.sellerId,
        entityType: "SupportTicket",
        entityId: ticket.id,
        action: AuditAction.UPDATE,
        after: { platformReply: true, status: ticket.status === "OPEN" ? "IN_PROGRESS" : ticket.status },
      },
    });
  });
  revalidatePath("/support");
  revalidatePath(`/support/${id}`);
  redirect(`/support/${id}?reply=recorded`);
}
