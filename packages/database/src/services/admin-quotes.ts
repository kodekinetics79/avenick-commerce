import { db } from "../client";
import { normalizeAuditPagination } from "./audit";
import { Prisma, RFQStatus, type Currency } from "@prisma/client";

export const ADMIN_QUOTE_STATUSES = [...Object.values(RFQStatus), "SUPERSEDED", "WITHDRAWN"] as const;
export type AdminQuoteStatus = (typeof ADMIN_QUOTE_STATUSES)[number];

/** One row per supplier revision, plus historical single-supplier requests. */
const register = Prisma.sql`
  WITH register AS (
    SELECT q."id", 'supplier' AS kind, r."rfqNumber", r."buyerId", r."companyId", q."sellerId",
      CASE WHEN q."status" = 'SUBMITTED' THEN 'QUOTED' ELSE q."status"::text END AS status,
      q."currency", q."total" AS total,
      GREATEST(q."createdAt", q."submittedAt", q."acceptedAt") AS activity
    FROM "RFQQuote" q JOIN "RFQRequest" r ON r."id" = q."rfqId"
    WHERE q."status" <> 'DRAFT'
    UNION ALL
    SELECT r."id", 'legacy' AS kind, r."rfqNumber", r."buyerId", r."companyId", r."sellerId",
      r."status"::text, r."currency", r."totalQuoted", r."updatedAt"
    FROM "RFQRequest" r
    WHERE r."quoteVersion" > 0 AND NOT EXISTS (SELECT 1 FROM "RFQQuote" q WHERE q."rfqId" = r."id" AND q."status" <> 'DRAFT')
  )`;

type RegisterRow = { id: string; kind: "supplier" | "legacy"; status: AdminQuoteStatus; activity: Date };

/** Admin read model only. Buyer decisions and PO authority stay in their governed services. */
export async function getAdminQuotes(filters: { page: number; limit: number; status?: AdminQuoteStatus; search?: string }) {
  const { page, limit } = normalizeAuditPagination(filters);
  const search = filters.search?.trim();
  // Escape SQL LIKE metacharacters so a search remains a literal substring.
  const pattern = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null;
  const where = Prisma.sql`WHERE ${filters.status ? Prisma.sql`x.status = ${filters.status}` : Prisma.sql`TRUE`}
    ${pattern ? Prisma.sql`AND (x."rfqNumber" ILIKE ${pattern}
      OR EXISTS (SELECT 1 FROM "Company" c WHERE c.id = x."companyId" AND c."nameEn" ILIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "SellerProfile" s WHERE s.id = x."sellerId" AND s."businessNameEn" ILIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "User" u WHERE u.id = x."buyerId" AND
        (u.email ILIKE ${pattern} OR concat_ws(' ', u."firstName", u."lastName") ILIKE ${pattern})))` : Prisma.empty}`;

  return db.$transaction(async (tx) => {
    const [rows, counts, statuses, accepted] = await Promise.all([
      tx.$queryRaw<RegisterRow[]>(Prisma.sql`${register} SELECT x.id, x.kind, x.status, x.activity FROM register x ${where}
        ORDER BY x.activity DESC, x.id DESC, x.kind DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`),
      tx.$queryRaw<Array<{ total: number }>>(Prisma.sql`${register} SELECT count(*)::int AS total FROM register x ${where}`),
      tx.$queryRaw<Array<{ status: AdminQuoteStatus; count: number }>>(Prisma.sql`${register} SELECT status, count(*)::int AS count FROM register GROUP BY status`),
      tx.$queryRaw<Array<{ currency: Currency; total: Prisma.Decimal | null }>>(Prisma.sql`${register} SELECT currency, sum(total) AS total FROM register WHERE status = 'ACCEPTED' GROUP BY currency`),
    ]);
    const [suppliers, legacy] = await Promise.all([
      tx.rFQQuote.findMany({
        where: { id: { in: rows.filter((r) => r.kind === "supplier").map((r) => r.id) } },
        include: {
          seller: { select: { businessNameEn: true } }, items: true,
          rfq: { include: { company: { select: { nameEn: true } }, _count: { select: { messages: true } } } },
          sourcePurchaseOrder: { select: { id: true, poNumber: true, status: true } },
        },
      }),
      tx.rFQRequest.findMany({
        where: { id: { in: rows.filter((r) => r.kind === "legacy").map((r) => r.id) } },
        include: { company: { select: { nameEn: true } }, seller: { select: { businessNameEn: true } }, items: true, _count: { select: { messages: true } } },
      }),
    ]);
    const supplierMap = new Map(suppliers.map((q) => [q.id, q]));
    const legacyMap = new Map(legacy.map((q) => [q.id, q]));
    const quotes = rows.map((row) => {
      if (row.kind === "legacy") return { ...legacyMap.get(row.id)!, status: row.status, sourcePurchaseOrder: null };
      const quote = supplierMap.get(row.id)!;
      return {
        id: quote.id, rfqNumber: quote.rfq.rfqNumber, buyerId: quote.rfq.buyerId,
        company: quote.rfq.company, seller: quote.seller, currency: quote.currency,
        totalQuoted: quote.total, quoteVersion: quote.revision, status: row.status,
        createdAt: quote.createdAt, updatedAt: row.activity,
        items: quote.items.map((item) => ({ id: item.id, nameEn: item.nameEn, quantity: item.quantity, unitQuoted: item.unitPrice })),
        _count: quote.rfq._count, sourcePurchaseOrder: quote.sourcePurchaseOrder,
      };
    });
    const buyers = await tx.user.findMany({
      where: { id: { in: [...new Set(quotes.map((q) => q.buyerId))] } },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    return {
      quotes, buyers, total: counts[0]?.total ?? 0,
      statusCounts: statuses.map((row) => ({ status: row.status, _count: { _all: row.count } })),
      acceptedSums: accepted.map((row) => ({ currency: row.currency, _sum: { totalQuoted: row.total } })),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
