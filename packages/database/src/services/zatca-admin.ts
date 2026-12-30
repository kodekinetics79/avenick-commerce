/**
 * What the platform's administrators list: its own invoices, every supplier's
 * documents, and sellers' tax profiles. Reads only. Callers authorise.
 */
import { Prisma, type ZatcaDocumentStatus } from "@prisma/client";
import { db } from "../client";
import { PLATFORM_SUPPLIER_KEY, profileIssues } from "./zatca-profile";

type PageRequest = { page: number; limit: number };
const window = ({ page, limit }: PageRequest) => ({ skip: (Math.max(1, page) - 1) * limit, take: limit });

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
        seller: { select: { businessNameEn: true, businessNameAr: true } },
        order: {
          select: {
            id: true,
            orderNumber: true,
            user: { select: { firstName: true, lastName: true } },
            company: { select: { nameEn: true, nameAr: true } },
          },
        },
      },
    }),
    db.taxInvoice.count({ where: PLATFORM_ROWS }),
  ]);
  return { rows, total };
}

/** Accepted documents need nobody; the rest are waiting or were refused. */
const OPEN_VIEW: ZatcaDocumentStatus[] = ["PENDING", "SUBMITTING", "REJECTED"];

type Response = { voided?: boolean; errors?: { code: string; message: string }[] } | null;
type Names = { nameEn: string | null; nameAr: string | null };

export async function listZatcaDocuments({ view, ...request }: PageRequest & { view: "open" | "all" }) {
  const where: Prisma.ZatcaDocumentWhereInput = view === "open" ? { status: { in: OPEN_VIEW } } : {};
  const [documents, total] = await Promise.all([
    db.zatcaDocument.findMany({
      where,
      // Waiting ones are worked oldest first; the full list is read newest first.
      orderBy: [{ issuedAt: view === "open" ? "asc" : "desc" }, { icv: view === "open" ? "asc" : "desc" }, { id: "asc" }],
      ...window(request),
      select: {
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
          select: {
            order: { select: { orderNumber: true } },
            seller: { select: { businessNameEn: true, businessNameAr: true } },
          },
        },
      },
    }),
    db.zatcaDocument.count({ where }),
  ]);

  // Numbers repeat across suppliers, so each row says whose it is.
  const keys = [...new Set(documents.map((document) => document.supplierKey))];
  const [sellers, profiles] = await Promise.all([
    db.sellerProfile.findMany({ where: { id: { in: keys } }, select: { id: true, businessNameEn: true, businessNameAr: true } }),
    db.zatcaTaxProfile.findMany({ where: { supplierKey: { in: keys } }, select: { supplierKey: true, legalNameEn: true, legalNameAr: true } }),
  ]);
  const names = new Map<string, Names>(profiles.map((row) => [row.supplierKey, { nameEn: row.legalNameEn, nameAr: row.legalNameAr }]));
  for (const row of sellers) names.set(row.id, { nameEn: row.businessNameEn, nameAr: row.businessNameAr });

  const rows = documents.map(({ response, taxInvoice, ...document }) => {
    const answer = response as Response;
    const seller = taxInvoice.seller;
    return {
      ...document,
      voided: !!answer?.voided,
      errors: answer?.errors ?? [],
      orderNumber: taxInvoice.order.orderNumber,
      supplier: names.get(document.supplierKey) ?? null,
      /** The seller whose goods the platform invoiced under its own name. */
      onBehalfOf:
        document.supplierKey === PLATFORM_SUPPLIER_KEY && seller
          ? { nameEn: seller.businessNameEn, nameAr: seller.businessNameAr }
          : null,
    };
  });
  return { rows, total };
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
