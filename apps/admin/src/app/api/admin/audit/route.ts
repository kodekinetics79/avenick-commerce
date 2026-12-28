import { auth } from "@/lib/auth-instance";
import { guarded, jsonOk, parsePagination, paginationMeta, ADMIN_ROLES } from "@avenick/auth";
import { getAuditLogs, normalizeAuditPagination, AuditAction } from "@avenick/database";
import { z } from "zod";

const QuerySchema = z.object({
  sellerId: z.string().trim().max(128).optional(),
  companyId: z.string().trim().max(128).optional(),
  actorId: z.string().trim().max(128).optional(),
  entityId: z.string().trim().max(128).optional(),
  entityType: z.string().trim().max(100).optional(),
  action: z.nativeEnum(AuditAction).optional(),
  search: z.string().trim().max(200).optional(),
});

export const GET = guarded({ auth, roles: ADMIN_ROLES }, async ({ req }) => {
  const sp = req.nextUrl.searchParams;
  const query = QuerySchema.parse({
    sellerId: sp.get("sellerId") || undefined,
    companyId: sp.get("companyId") || undefined,
    actorId: sp.get("actorId") || undefined,
    entityId: sp.get("entityId") || undefined,
    entityType: sp.get("entityType") || undefined,
    action: sp.get("action") || undefined,
    search: sp.get("search") || undefined,
  });
  const pagination = normalizeAuditPagination(parsePagination(sp, { defaultLimit: 50 }));

  const { logs, total } = await getAuditLogs({ ...pagination, ...query });
  return jsonOk(logs, { meta: paginationMeta({ ...pagination, skip: (pagination.page - 1) * pagination.limit }, total) });
});
