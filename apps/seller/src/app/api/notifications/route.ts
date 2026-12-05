import { auth } from "@/lib/auth-instance";
import { guarded, jsonErr, jsonOk } from "@avenick/auth";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";
import { db } from "@avenick/database";
import { z } from "zod";

export const GET = guarded({ auth }, async ({ userId }) => {
  const items = await db.notification.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      type: true,
      titleEn: true,
      titleAr: true,
      bodyEn: true,
      bodyAr: true,
      isRead: true,
      createdAt: true,
    },
  });
  const unread = items.filter((n) => !n.isRead).length;
  return jsonOk({ items, unread });
});

const MarkReadSchema = z.object({ id: z.string().optional() });

export const POST = guarded({ auth }, async ({ req, userId, requestId }) => {
  const bodyResult = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
  if (!bodyResult.ok) return jsonErr(bodyResult.error, bodyResult.status, requestId);
  const body = MarkReadSchema.parse(bodyResult.data);
  const result = body.id
    ? await db.notification.updateMany({ where: { id: body.id, userId }, data: { isRead: true } })
    : await db.notification.updateMany({
        where: { userId, isRead: false },
        data: { isRead: true },
      });
  return jsonOk({ updated: result.count });
});
