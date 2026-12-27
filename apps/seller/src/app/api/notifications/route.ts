import { auth } from "@/lib/auth-instance";
import { getServerSellerContext } from "@/lib/seller-server";
import { ApiError, guarded, jsonErr, jsonOk } from "@avenick/auth";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";
import { db, Prisma, requireCurrentSellerActor, type Notification } from "@avenick/database";
import { z } from "zod";

const guard = { auth, roles: ["SELLER_OWNER", "SELLER_STAFF"] as Array<"SELLER_OWNER" | "SELLER_STAFF"> };
type NotificationView = Pick<Notification, "id" | "type" | "titleEn" | "titleAr" | "bodyEn" | "bodyAr" | "isRead" | "createdAt">;

async function inSellerNotificationScope<T>(
  userId: string,
  action: (tx: Prisma.TransactionClient, where: Prisma.Sql) => Promise<T>,
) {
  const context = await getServerSellerContext();
  if (!context || context.userId !== userId) throw new ApiError("Active seller account required", 403);
  try {
    return await db.$transaction(async (tx) => {
      // A notification stays personal to its recipient. Organization access is
      // rechecked under the same actor fence used for seller business writes.
      const actor = await requireCurrentSellerActor(tx, userId, context.seller.id, []);
      const permissions = actor.sellerMemberships.find((row) => row.sellerId === context.seller.id)?.permissions ?? [];
      const canReadRfq = actor.role === "SELLER_OWNER" || permissions.includes("*") || permissions.includes("rfqs.view");
      // RFQ notifications contain private request references. Recipient alone
      // cannot authorize them after a member changes organization or loses a
      // grant. Untagged personal notices remain personal; explicitly tagged
      // seller/company events cannot cross organization or portal boundaries.
      const where = Prisma.sql`
        n."userId" = ${userId}
        AND (n."data"->>'sellerId' IS NULL OR n."data"->>'sellerId' = ${context.seller.id})
        AND n."data"->>'companyId' IS NULL
        AND (n."type" <> 'RFQ' OR (${canReadRfq} AND EXISTS (
          SELECT 1 FROM "RFQSupplierInvitation" invitation
          WHERE invitation."rfqId" = n."data"->>'rfqId'
            AND invitation."sellerId" = ${context.seller.id}
        )))`;
      return action(tx, where);
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Current seller")) {
      throw new ApiError("Active seller account required", 403);
    }
    throw error;
  }
}

export const GET = guarded(guard, async ({ userId }) => {
  const items = await inSellerNotificationScope(userId, (tx, where) => tx.$queryRaw<NotificationView[]>(Prisma.sql`
    SELECT n."id", n."type", n."titleEn", n."titleAr", n."bodyEn", n."bodyAr", n."isRead", n."createdAt"
    FROM "Notification" n WHERE ${where}
    ORDER BY n."createdAt" DESC, n."id" DESC LIMIT 20
  `));
  const unread = items.filter((n) => !n.isRead).length;
  return jsonOk({ items, unread });
});

const MarkReadSchema = z.object({ id: z.string().optional() });

export const POST = guarded(guard, async ({ req, userId, requestId }) => {
  const bodyResult = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
  if (!bodyResult.ok) return jsonErr(bodyResult.error, bodyResult.status, requestId);
  const body = MarkReadSchema.parse(bodyResult.data);
  const updated = await inSellerNotificationScope(userId, (tx, where) => tx.$executeRaw(Prisma.sql`
    UPDATE "Notification" n SET "isRead" = true
    WHERE ${where} AND n."isRead" = false
      ${body.id ? Prisma.sql`AND n."id" = ${body.id}` : Prisma.empty}
  `));
  return jsonOk({ updated });
});
