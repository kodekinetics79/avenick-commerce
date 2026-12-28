import { db, Prisma, type AuditAction } from "../index";

export interface LogAuditInput {
  actorId: string;
  entityType: string;
  entityId: string;
  action: AuditAction;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  ipAddress?: string;
  userAgent?: string;
  sellerId?: string;
  companyId?: string;
}

/** Write an audit entry. Use inside transactions via `tx ?? db`. */
export function logAudit(input: LogAuditInput, tx?: Prisma.TransactionClient) {
  const client = tx ?? db;
  return client.auditLog.create({
    data: {
      actorId: input.actorId,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      before: input.before,
      after: input.after,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      sellerId: input.sellerId,
      companyId: input.companyId,
    },
  });
}

export interface AuditLogFilters {
  page: number;
  limit: number;
  sellerId?: string;
  companyId?: string;
  entityId?: string;
  entityType?: string;
  action?: AuditAction;
  actorId?: string;
  search?: string;
}

export function normalizeAuditPagination(filters: { page: number; limit: number }) {
  return {
    page: Number.isFinite(filters.page) ? Math.max(1, Math.min(10_000, Math.floor(filters.page))) : 1,
    limit: Number.isFinite(filters.limit) ? Math.max(1, Math.min(100, Math.floor(filters.limit))) : 50,
  };
}

export async function getAuditLogs(filters: AuditLogFilters) {
  const { page, limit } = normalizeAuditPagination(filters);
  const where: Prisma.AuditLogWhereInput = {
    ...(filters.companyId ? { companyId: filters.companyId } : {}),
    ...(filters.entityId ? { entityId: filters.entityId } : {}),
    ...(filters.sellerId ? { sellerId: filters.sellerId } : {}),
    ...(filters.entityType ? { entityType: filters.entityType } : {}),
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.actorId ? { actorId: filters.actorId } : {}),
    ...(filters.search
      ? {
          OR: [
            { entityId: { contains: filters.search, mode: "insensitive" } },
            { entityType: { contains: filters.search, mode: "insensitive" } },
            { actor: { email: { contains: filters.search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [logs, total] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
      include: {
        actor: { select: { id: true, email: true, firstName: true, lastName: true, role: true } },
      },
    }),
    db.auditLog.count({ where }),
  ]);

  return { logs, total };
}

/** Distinct entity types present in the log, for filter tabs. */
export async function getAuditEntityTypes() {
  const rows = await db.auditLog.findMany({
    distinct: ["entityType"],
    select: { entityType: true },
    orderBy: { entityType: "asc" },
  });
  return rows.map((r) => r.entityType);
}

/** Seller form/CSV edits record UPDATE or STATUS_CHANGE, not PRICE_CHANGE. */
export async function getPriceChangeAudit(limit = 10) {
  const take = normalizeAuditPagination({ page: 1, limit }).limit;
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT a.id FROM "AuditLog" a
    WHERE a.action = 'PRICE_CHANGE' OR (
      a."entityType" = 'Product' AND a.action IN ('UPDATE', 'STATUS_CHANGE') AND (
        (a.before->>'price' IS NOT NULL AND a.after->>'price' IS NOT NULL
          AND a.before->>'price' <> a.after->>'price')
        OR (jsonb_typeof(a.before->'prices') = 'array' AND jsonb_typeof(a.after->'prices') = 'array'
          AND (SELECT jsonb_agg(v - 'statutoryCountry' ORDER BY (v - 'statutoryCountry')::text)
               FROM jsonb_array_elements(CASE WHEN jsonb_typeof(a.before->'prices') = 'array' THEN a.before->'prices' ELSE '[]' END) v)
              IS DISTINCT FROM
              (SELECT jsonb_agg(v - 'statutoryCountry' ORDER BY (v - 'statutoryCountry')::text)
               FROM jsonb_array_elements(CASE WHEN jsonb_typeof(a.after->'prices') = 'array' THEN a.after->'prices' ELSE '[]' END) v))
      )
    ) ORDER BY a."createdAt" DESC, a.id DESC LIMIT ${take}
  `);
  return db.auditLog.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: { actor: { select: { firstName: true, lastName: true } } },
  });
}
