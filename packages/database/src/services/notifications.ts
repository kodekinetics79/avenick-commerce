import type { NotificationType, Prisma } from "@prisma/client";
import { isRecordId } from "@avenick/utils";
import { db } from "../index";

export interface NewNotification {
  userId: string;
  type: NotificationType;
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  data?: Prisma.InputJsonValue;
}

/** Record an in-app notification. Pass the caller's transaction so it commits with the change. */
export async function notifyUser(tx: Prisma.TransactionClient, notification: NewNotification): Promise<void> {
  await tx.notification.create({ data: notification });
}

export const NOTIFICATION_PAGE_SIZE = 20;

/**
 * The storefront page a notification leads to, or null. The path is always
 * assembled here from a record id of a known kind: a URL or path stored in
 * `data` is never followed, so a notification cannot send anyone off-site.
 * `rfqCompanies` holds only the RFQs the reader may open, mapped to the owning
 * company (null for a personal one).
 */
export function notificationHref(data: unknown, rfqCompanies: ReadonlyMap<string, string | null>): string | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const row = data as Record<string, unknown>;
  // Seller-workspace and invitation notices have no storefront page.
  if (row.sellerId !== undefined || row.invitationId !== undefined) return null;
  const id = (key: string) => (isRecordId(row[key]) ? (row[key] as string) : null);

  if (id("threadId")) return `/account/messages/${id("threadId")}`;
  if (id("ticketId")) return `/support/${id("ticketId")}`;
  if (id("joinRequestId")) return "/b2b/team";
  const rfqId = id("rfqId");
  if (rfqId) {
    const companyId = rfqCompanies.get(rfqId);
    if (companyId === undefined) return null;
    if (companyId === null) return `/quotes/${rfqId}`;
    return id("purchaseOrderId") ? "/b2b/purchase-orders" : `/b2b/rfq/${rfqId}`;
  }
  return id("orderId") ? `/orders/${id("orderId")}` : null;
}

export async function countUnreadNotifications(userId: string): Promise<number> {
  return db.notification.count({ where: { userId, isRead: false } });
}

/** One page of the reader's own notifications, newest first. */
export async function listNotifications(userId: string, page = 1) {
  const current = Number.isInteger(page) && page > 0 ? Math.min(page, 10_000) : 1;
  const [rows, total, unread] = await Promise.all([
    db.notification.findMany({
      where: { userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (current - 1) * NOTIFICATION_PAGE_SIZE,
      take: NOTIFICATION_PAGE_SIZE,
    }),
    db.notification.count({ where: { userId } }),
    countUnreadNotifications(userId),
  ]);

  const rfqIds = rows.map((row) => (row.data as { rfqId?: unknown } | null)?.rfqId).filter(isRecordId);
  const rfqs = rfqIds.length
    ? await db.rFQRequest.findMany({
        where: {
          id: { in: rfqIds },
          OR: [
            { companyId: null, buyerId: userId },
            { company: { members: { some: { userId, isActive: true } } } },
          ],
        },
        select: { id: true, companyId: true },
      })
    : [];
  const rfqCompanies = new Map(rfqs.map((rfq) => [rfq.id, rfq.companyId]));

  return {
    items: rows.map(({ data, userId: _owner, ...row }) => ({ ...row, href: notificationHref(data, rfqCompanies) })),
    total,
    unread,
    page: current,
    pageCount: Math.max(1, Math.ceil(total / NOTIFICATION_PAGE_SIZE)),
  };
}

/** False when the notification is not the reader's (or does not exist). */
export async function markNotificationRead(userId: string, notificationId: string): Promise<boolean> {
  const result = await db.notification.updateMany({ where: { id: notificationId, userId }, data: { isRead: true } });
  return result.count > 0;
}

export async function markAllNotificationsRead(userId: string): Promise<number> {
  const result = await db.notification.updateMany({ where: { userId, isRead: false }, data: { isRead: true } });
  return result.count;
}
