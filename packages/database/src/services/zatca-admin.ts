/**
 * What the platform's administrators list: its own invoices, every supplier's
 * documents, and sellers' tax profiles. Reads only. Callers authorise.
 */
import { Prisma, type ZatcaDocumentStatus } from "@prisma/client";
import { db } from "../client";
import { awaitingDrafts } from "./zatca-invoices";
import { PLATFORM_SUPPLIER_KEY, profileIssues } from "./zatca-profile";
import { HELD_FOR_A_PERSON } from "./zatca-submission";

type PageRequest = { page: number; limit: number };
const window = ({ page, limit }: PageRequest) => ({ skip: (Math.max(1, page) - 1) * limit, take: limit });

/**
 * The sellers whose goods a platform row bills: named by the key of a late row,
 * and otherwise read from its lines. A platform row has no seller of its own.
 */
function billedSellers(row: {
  supplierKey: string | null;
  sellerSnapshot: Prisma.JsonValue;
  order: { items: { id: string; sellerId: string }[] };
}): string[] {
  const late = `${PLATFORM_SUPPLIER_KEY}:`;
  if (row.supplierKey?.startsWith(late)) return [row.supplierKey.slice(late.length)];
  const snapshot = row.sellerSnapshot as { lines?: { orderItemId?: string }[] } | null;
  const lines = new Set(snapshot?.lines?.map((line) => line.orderItemId));
  const sellers = row.order.items.filter((item) => lines.has(item.id) && item.sellerId !== PLATFORM_SUPPLIER_KEY);
  return [...new Set(sellers.map((item) => item.sellerId))];
}

/** Looks the sellers up once for a page of rows, and gives each row its own. */
async function sellerNames(ids: string[]) {
  const rows = await db.sellerProfile.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, businessNameEn: true, businessNameAr: true },
  });
  const byId = new Map(rows.map(({ id, ...names }) => [id, names]));
  return (wanted: string[]) => wanted.flatMap((id) => byId.get(id) ?? []);
}

const ORDER_ITEMS = { select: { id: true, sellerId: true } } satisfies Prisma.Order$itemsArgs;

/**
 * Rows the platform signs for. A late deemed-supplier row is keyed
 * "PLATFORM:<sellerId>", so the key alone would miss it.
 */
const PLATFORM_ROWS: Prisma.TaxInvoiceWhereInput = {
  OR: [{ sellerId: null }, { supplierKey: { startsWith: PLATFORM_SUPPLIER_KEY } }],
};

export async function listPlatformInvoices(request: PageRequest) {
  const [rows, total] = await Promise.all([
    db.taxInvoice.findMany({
      where: PLATFORM_ROWS,
      // What is not issued yet first: it is what needs someone.
      orderBy: [{ issuedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }, { id: "asc" }],
      ...window(request),
      select: {
        id: true,
        invoiceNo: true,
        issuedAt: true,
        holdReason: true,
        invoiceType: true,
        submissionStatus: true,
        totalAmount: true,
        currency: true,
        supplierKey: true,
        sellerSnapshot: true,
        order: {
          select: {
            id: true,
            items: ORDER_ITEMS,
            orderNumber: true,
            user: { select: { firstName: true, lastName: true } },
            company: { select: { nameEn: true, nameAr: true } },
          },
        },
      },
    }),
    db.taxInvoice.count({ where: PLATFORM_ROWS }),
  ]);
  const billed = rows.map(billedSellers);
  const named = await sellerNames(billed.flat());
  return {
    rows: rows.map(({ sellerSnapshot: _, order: { items: __, ...order }, ...row }, index) => ({
      ...row,
      order,
      /** The sellers whose goods the platform invoiced under its own name. */
      onBehalfOf: named(billed[index]!),
    })),
    total,
  };
}

/** Accepted documents need nobody; the rest are waiting or were refused. */
const WAITING: ZatcaDocumentStatus[] = ["PENDING", "SUBMITTING"];

const DOCUMENT = {
  id: true,
  supplierKey: true,
  number: true,
  typeCode: true,
  profile: true,
  status: true,
  isTest: true,
  issuedAt: true,
  attempts: true,
  nextAttemptAt: true,
  httpStatus: true,
  response: true,
  totalAmount: true,
  taxInvoiceId: true,
  taxInvoice: {
    select: { supplierKey: true, sellerSnapshot: true, order: { select: { orderNumber: true, items: ORDER_ITEMS } } },
  },
} satisfies Prisma.ZatcaDocumentSelect;

const documents = (
  where: Prisma.ZatcaDocumentWhereInput,
  orderBy: Prisma.ZatcaDocumentOrderByWithRelationInput[],
  page: { skip: number; take: number },
) => db.zatcaDocument.findMany({ where, orderBy, ...page, select: DOCUMENT });

/**
 * One page of what needs somebody: the waiting ones first, however many were
 * refused before them, then the refused. The simplified lead the waiting, oldest
 * first, as they have a day to be reported.
 */
async function openDocuments(request: PageRequest) {
  const waiting: Prisma.ZatcaDocumentWhereInput = { status: { in: WAITING } };
  const refused: Prisma.ZatcaDocumentWhereInput = { status: "REJECTED" };
  const [waitingTotal, refusedTotal] = await Promise.all([
    db.zatcaDocument.count({ where: waiting }),
    db.zatcaDocument.count({ where: refused }),
  ]);
  const { skip, take } = window(request);
  const oldest: Prisma.ZatcaDocumentOrderByWithRelationInput[] = [{ issuedAt: "asc" }, { icv: "asc" }, { id: "asc" }];
  // The database orders the profiles as STANDARD, SIMPLIFIED.
  const first = skip < waitingTotal ? await documents(waiting, [{ profile: "desc" }, ...oldest], { skip, take }) : [];
  const rest =
    first.length < take
      ? await documents(refused, oldest, { skip: Math.max(0, skip - waitingTotal), take: take - first.length })
      : [];
  return { found: [...first, ...rest], total: waitingTotal + refusedTotal };
}

/** The full list is read newest first. */
async function allDocuments(request: PageRequest) {
  const [found, total] = await Promise.all([
    documents({}, [{ issuedAt: "desc" }, { icv: "desc" }, { id: "asc" }], window(request)),
    db.zatcaDocument.count(),
  ]);
  return { found, total };
}

type Response = { voided?: boolean; errors?: { code: string; message: string }[] } | null;
type Names = { nameEn: string | null; nameAr: string | null };

export async function listZatcaDocuments({ view, ...request }: PageRequest & { view: "open" | "all" }) {
  const { found, total } = view === "open" ? await openDocuments(request) : await allDocuments(request);

  // Numbers repeat across suppliers, so each row says whose it is.
  const keys = [...new Set(found.map((document) => document.supplierKey))];
  const billed = found.map((document) =>
    document.supplierKey === PLATFORM_SUPPLIER_KEY ? billedSellers(document.taxInvoice) : [],
  );
  const [sellers, profiles, named] = await Promise.all([
    db.sellerProfile.findMany({ where: { id: { in: keys } }, select: { id: true, businessNameEn: true, businessNameAr: true } }),
    db.zatcaTaxProfile.findMany({ where: { supplierKey: { in: keys } }, select: { supplierKey: true, legalNameEn: true, legalNameAr: true } }),
    sellerNames(billed.flat()),
  ]);
  const names = new Map<string, Names>(profiles.map((row) => [row.supplierKey, { nameEn: row.legalNameEn, nameAr: row.legalNameAr }]));
  for (const row of sellers) names.set(row.id, { nameEn: row.businessNameEn, nameAr: row.businessNameAr });

  const rows = found.map(({ response, taxInvoice, ...document }, index) => {
    const answer = response as Response;
    return {
      ...document,
      // A held document has no next attempt to show.
      nextAttemptAt: document.nextAttemptAt?.getTime() === HELD_FOR_A_PERSON.getTime() ? null : document.nextAttemptAt,
      voided: !!answer?.voided,
      errors: answer?.errors ?? [],
      orderNumber: taxInvoice.order.orderNumber,
      supplier: names.get(document.supplierKey) ?? null,
      /** The sellers whose goods the platform invoiced under its own name. */
      onBehalfOf: named(billed[index]!),
    };
  });
  return { rows, total };
}

/**
 * Paid orders whose drafts could not be written and still have none, oldest first.
 * The scheduled run keeps trying them.
 */
export async function listOrdersAwaitingInvoice(limit: number) {
  const where: Prisma.ZatcaOwedDraftWhereInput = { order: awaitingDrafts() };
  const [rows, total] = await Promise.all([
    db.zatcaOwedDraft.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { orderId: "asc" }],
      take: limit,
      select: { orderId: true, lastTriedAt: true, order: { select: { orderNumber: true } } },
    }),
    db.zatcaOwedDraft.count({ where }),
  ]);
  return { rows: rows.map(({ order, ...row }) => ({ ...row, orderNumber: order.orderNumber })), total };
}

/**
 * Simplified documents must reach ZATCA within 24 hours of issue, with warnings
 * at 2, 12 and 20 (spec 6.4). Test documents have no deadline.
 */
export async function countUnsentSimplified(now: Date = new Date()) {
  const older = (hours: number) =>
    db.zatcaDocument.count({
      where: {
        profile: "SIMPLIFIED",
        status: { in: ["PENDING", "SUBMITTING"] },
        isTest: false,
        issuedAt: { lte: new Date(now.getTime() - hours * 3_600_000) },
      },
    });
  const [over2, over12, over20, over24] = await Promise.all([older(2), older(12), older(20), older(24)]);
  return { over2, over12, over20, over24 };
}

export async function listSellerTaxProfiles(request: PageRequest) {
  const where: Prisma.ZatcaTaxProfileWhereInput = { supplierKey: { not: PLATFORM_SUPPLIER_KEY } };
  const [profiles, total] = await Promise.all([
    db.zatcaTaxProfile.findMany({
      where,
      orderBy: [{ verifiedAt: { sort: "asc", nulls: "first" } }, { updatedAt: "desc" }, { id: "asc" }],
      ...window(request),
      include: { seller: { select: { businessNameEn: true, businessNameAr: true } } },
    }),
    db.zatcaTaxProfile.count({ where }),
  ]);
  return { rows: profiles.map(({ seller, ...profile }) => ({ profile, seller, issues: profileIssues(profile) })), total };
}
