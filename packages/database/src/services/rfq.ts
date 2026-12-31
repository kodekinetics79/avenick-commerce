import { PUBLIC_CATALOG_SELLER, TRADING_SELLER_WHERE } from "./seller-visibility";
import { Prisma, type RFQStatus } from "@prisma/client";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { db, AuditAction, type Currency } from "../index";
import { appQuoteLineNotes } from "./rfq-app-quote";
import {
  assertRequiredVariantSelection,
  lockCompanyApprovalRows,
  lockProductCommercialRows,
  lockSellerCommercialRows,
  lockUserCommerceRows,
  requireCurrentCompanyActor,
  requireCurrentSellerActor,
} from "./checkout-invariants";
import { quoteApprovalEvidence, resolveDeliverySite } from "./purchase-order-snapshots";
import { validateInvitedRFQRequirements } from "./rfq-invitations";
import { assertMatchingIdempotencyFingerprint } from "./commerce-governance";
import { verificationBasisWhere } from "./verification-basis";

function generateRfqNumber(): string {
  const year = new Date().getFullYear();
  const time = Date.now().toString(36).toUpperCase().slice(-6);
  const rand = Math.floor(100 + Math.random() * 900);
  return `RFQ-${year}-${time}${rand}`;
}

// ─── BUYER SIDE ───────────────────────────────────────────────────────────────

export interface CreateRFQInput {
  buyerId: string;
  companyId?: string;
  creationKey?: string;
  /** Personal buyer invitation only; never combine with company scope.
   * Omitted: the public sellers of the requested products are invited. */
  inviteSellerIds?: string[];
  /** Refuse a personal RFQ that would reach no supplier; nobody can route it later. */
  requireSupplier?: boolean;
  responseDueAt?: Date;
  awardByAt?: Date;
  currency?: Currency;
  notes?: string;
  requiredBy?: Date;
  items: Array<{ nameEn: string; quantity: number; notes?: string; productId?: string }>;
}

/** Omitted deadlines represent server defaults, not a new intent on each retry.
 * Catalogue names are resolved by the server and are not buyer intent.
 */
function personalRfqFingerprint(input: CreateRFQInput): string {
  const canonical = JSON.stringify({
    buyerId: input.buyerId, isPersonal: true, currency: input.currency ?? "AED",
    notes: input.notes?.trim() || null, requiredBy: input.requiredBy?.toISOString() ?? null,
    responseDueAt: input.responseDueAt?.toISOString() ?? null, awardByAt: input.awardByAt?.toISOString() ?? null,
    sellers: [...(input.inviteSellerIds ?? [])].sort(),
    items: input.items.map((item) => ({ productId: item.productId ?? null,
      nameEn: item.productId ? null : item.nameEn.trim(), quantity: item.quantity, notes: item.notes?.trim() || null,
    })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  });
  return bytesToHex(sha256(new TextEncoder().encode(canonical)));
}

/** Read an existing identity before mutable catalogue validation at API boundaries.
 * Creation still repeats this check under its transaction lock, so this read
 * is an optimization, never the uniqueness fence.
 */
export async function findPersonalRfqCreationReplay(input: CreateRFQInput, client: Pick<Prisma.TransactionClient, "rFQRequest"> = db) {
  const creationKey = input.creationKey?.trim();
  if (input.companyId || !creationKey) return null;
  const existing = await client.rFQRequest.findUnique({
    where: { buyerId_buyerCreationKey: { buyerId: input.buyerId, buyerCreationKey: creationKey } },
    include: { items: true },
  });
  if (existing) assertMatchingIdempotencyFingerprint(existing.requestFingerprint, personalRfqFingerprint(input));
  return existing;
}

export async function createRFQ(input: CreateRFQInput) {
  if (input.items.length === 0) throw new Error("An RFQ must contain at least one item");
  const creationKey = input.creationKey?.trim();
  if (input.creationKey !== undefined && (!creationKey || input.creationKey.length > 200)) {
    throw new Error("A bounded RFQ creation key is required");
  }

  if (input.inviteSellerIds !== undefined && input.companyId) throw new Error("Personal invitations cannot use company scope");
  if (!input.companyId) {
    const sellerIds = input.inviteSellerIds ?? [];
    if ((input.inviteSellerIds !== undefined && !sellerIds.length) || sellerIds.length > 3 || new Set(sellerIds).size !== sellerIds.length
      || sellerIds.some((id) => !id.trim() || id.length > 128)) {
      throw new Error("Select between 1 and 3 distinct valid suppliers");
    }
    const responseDueAt = input.responseDueAt ?? new Date(Date.now() + 7 * 86_400_000);
    const awardByAt = input.awardByAt ?? new Date(responseDueAt.getTime() + 7 * 86_400_000);
    const requestFingerprint = creationKey ? personalRfqFingerprint(input) : null;
    return db.$transaction(async (tx) => {
      if (creationKey) {
        await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`personal-rfq-create:${JSON.stringify([input.buyerId, creationKey])}`}))`);
        const existing = await findPersonalRfqCreationReplay(input, tx);
        if (existing) return existing;
      }
      // Replays do not revalidate elapsed deadlines or mutable catalogue facts.
      validateInvitedRFQRequirements({ ...input, responseDueAt, awardByAt });
      let sellers = await tx.sellerProfile.findMany({
        where: { ...PERSONAL_RFQ_PUBLIC_SELLER, id: { in: sellerIds } },
        select: { id: true, userId: true },
      });
      if (sellers.length !== sellerIds.length) throw new Error("Every invited supplier must be active in the public marketplace");
      const productIds = [...new Set(input.items.flatMap((item) => item.productId ? [item.productId] : []))];
      if (productIds.length && await tx.product.count({ where: {
        id: { in: productIds }, status: "ACTIVE", deletedAt: null, isPubliclyDiscoverable: true,
        seller: PUBLIC_CATALOG_SELLER,
      } }) !== productIds.length) throw new Error("Referenced RFQ products must be active in the public marketplace");
      // No list sent: the sellers of the product lines are who can answer.
      if (input.inviteSellerIds === undefined) {
        if (productIds.length) {
          sellers = await tx.sellerProfile.findMany({
            where: { AND: [PERSONAL_RFQ_PUBLIC_SELLER, { products: { some: { id: { in: productIds } } } }] },
            select: { id: true, userId: true },
          });
        }
        if (sellers.length > 3) throw new Error("This request covers products from more than 3 suppliers. Send a separate request for each supplier.");
        if (!sellers.length && input.requireSupplier) {
          throw new Error("No supplier can receive this request. Ask for a quote from a product page so it reaches the supplier who sells it.");
        }
      }
      const rfq = await tx.rFQRequest.create({
        data: {
          rfqNumber: generateRfqNumber(), buyerId: input.buyerId, companyId: null, isPersonal: true,
          buyerCreationKey: creationKey, requestFingerprint,
          status: "SUBMITTED", currency: input.currency ?? "AED", notes: input.notes?.trim() || null,
          responseDueAt, awardByAt, expiresAt: awardByAt, requiredBy: input.requiredBy,
          items: { create: input.items.map((item) => ({ ...item, nameEn: item.nameEn.trim(), notes: item.notes?.trim() || null })) },
          invitations: { create: sellers.map((seller) => ({ sellerId: seller.id, invitedById: input.buyerId, isBuyerInitiated: true })) },
        },
        include: { items: true },
      });
      await tx.auditLog.create({ data: {
        actorId: input.buyerId, entityType: "RFQRequest", entityId: rfq.id, action: AuditAction.CREATE,
        after: { status: rfq.status, isBuyerInitiated: true, invitationCount: sellers.length },
      } });
      await tx.notification.createMany({ data: sellers.map((seller) => ({
        userId: seller.userId, type: "RFQ" as const, titleEn: "New personal RFQ invitation",
        bodyEn: `You have been invited to quote ${rfq.rfqNumber}.`, data: { rfqId: rfq.id },
      })) });
      return rfq;
    });
  }

  return db.rFQRequest.create({
    data: {
      rfqNumber: generateRfqNumber(),
      buyerId: input.buyerId,
      companyId: input.companyId,
      creationKey: creationKey || undefined,
      status: "SUBMITTED",
      currency: input.currency ?? "AED",
      notes: input.notes,
      requiredBy: input.requiredBy,
      items: {
        create: input.items.map((i) => ({
          nameEn: i.nameEn,
          quantity: i.quantity,
          notes: i.notes,
          productId: i.productId,
        })),
      },
    },
    include: { items: true },
  });
}

/** Public seller choices never depend on the buyer's company or supplier directory. */
const PERSONAL_RFQ_PUBLIC_SELLER = {
  ...TRADING_SELLER_WHERE,
  products: { some: { status: "ACTIVE", deletedAt: null, isPubliclyDiscoverable: true, isB2BEnabled: true } },
} satisfies Prisma.SellerProfileWhereInput;

export async function listPersonalRfqSellers() {
  return db.sellerProfile.findMany({
    where: PERSONAL_RFQ_PUBLIC_SELLER, orderBy: [{ businessNameEn: "asc" }, { id: "asc" }], take: 100,
    select: { id: true, businessNameEn: true },
  });
}

/** A company workspace and the buyer's personal workspace are disjoint. */
function buyerRfqScope(opts: { buyerId: string; companyId?: string }): Prisma.RFQRequestWhereInput {
  return opts.companyId ? { companyId: opts.companyId } : { buyerId: opts.buyerId, companyId: null };
}

const buyerQuoteInclude = {
  where: { status: { in: ["SUBMITTED", "ACCEPTED"] } },
  orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
  include: { seller: { select: { businessNameEn: true, tier: true } }, items: true },
} satisfies Prisma.RFQQuoteFindManyArgs;

/** Project the latest response (or immutable winner), without changing legacy prices. */
function withSupplierResponse<T extends {
  acceptedQuoteId: string | null; totalQuoted: Prisma.Decimal | null;
  quotes: Array<{ id: string; total: Prisma.Decimal }>;
}>(rfq: T) {
  const quote = rfq.quotes.find((row) => row.id === rfq.acceptedQuoteId) ?? rfq.quotes[0];
  const { quotes, ...rest } = rfq;
  return { ...rest, totalQuoted: quote?.total ?? rfq.totalQuoted, supplierQuotes: quotes as T["quotes"] };
}

export async function getRFQsForBuyer(opts: { buyerId: string; companyId?: string }) {
  const where = buyerRfqScope(opts);

  const rows = await db.rFQRequest.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      items: true,
      quotes: buyerQuoteInclude,
      seller: { select: { businessNameEn: true, tier: true } },
      _count: { select: { messages: true } },
    },
  });
  return rows.map(withSupplierResponse);
}

/**
 * How many messages the buyer's RFQ page carries. `messageTotal` on the DTO
 * says how many exist, so the page can state "latest N of M" honestly.
 */
export const RFQ_MESSAGE_WINDOW = 50;

/**
 * Object-scoped detail: only the requesting buyer (or their company) can read it.
 *
 * Messages are the newest RFQ_MESSAGE_WINDOW, returned oldest-first. Fetching
 * `asc, take` would hand back the first fifty forever, so on a long thread the
 * buyer would never see the seller's latest reply; fetching newest-first and
 * flipping keeps the window on the live end of the conversation while the
 * DTO stays chronological. The id tiebreak makes the order deterministic when
 * two messages share a timestamp.
 */
export async function getRFQForBuyer(opts: { rfqId: string; buyerId: string; companyId?: string }) {
  const rfq = await db.rFQRequest.findFirst({
    where: {
      id: opts.rfqId,
      ...buyerRfqScope(opts),
    },
    include: {
      items: true,
      quotes: buyerQuoteInclude,
      invitations: { select: { id: true } },
      seller: {
        select: {
          businessNameEn: true,
          tier: true,
          // THE BASIS A VERIFIED MARK MAY CITE, by the same rule the product page
          // applies (services/products.ts, getProductBySlug). The stored tier is
          // not one: the pilot importer and the seed scripts write VERIFIED on
          // sellers that have no reviewed document. Type and date only — the
          // file, its name and the reviewer never leave this function.
          documents: {
            where: verificationBasisWhere(),
            orderBy: { reviewedAt: "desc" },
            take: 1,
            select: { type: true, reviewedAt: true },
          },
        },
      },
      messages: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: RFQ_MESSAGE_WINDOW },
      _count: { select: { messages: true } },
    },
  });
  if (!rfq) return null;
  const { _count, messages, seller, ...rest } = rfq;
  const reviewed = seller?.documents[0];
  return {
    ...withSupplierResponse(rest),
    seller: seller
      ? {
          businessNameEn: seller.businessNameEn,
          tier: seller.tier,
          // null, not a guess, when no approved document stands.
          verification: reviewed?.reviewedAt ? { type: reviewed.type, reviewedAt: reviewed.reviewedAt } : null,
        }
      : null,
    messages: messages.reverse(),
    messageTotal: _count.messages,
  };
}

const EXPLICIT_AWARD_REQUIRED = "An explicit supplier quote award is required for an invited RFQ";
const PORTAL_ONLY_QUOTE = "This quote has details the app cannot show. Open it in the buyer portal to review and accept it.";

/**
 * After a conflict the app offers Accept again while its lines still show the
 * older quote; only the total is refreshed. So a revised quote is acceptable
 * there only if price is all that moved, and the total shows that it did.
 */
async function assertAppCanShow(tx: Prisma.TransactionClient, rfqId: string, quoteId: string) {
  const { items: requested } = await tx.rFQRequest.findUniqueOrThrow({ where: { id: rfqId }, include: { items: true } });
  const quotes = await tx.rFQQuote.findMany({ where: { rfqId, status: { not: "DRAFT" } }, include: { items: true } });
  const quote = quotes.find((candidate) => candidate.id === quoteId)!;
  const goodsAndTerms = (q: typeof quote) => JSON.stringify([q.leadTimeDays, q.paymentTermsDays, q.notes,
    q.items.map((item) => [item.rfqItemId, item.productId, item.variantId, item.sku, item.nameEn].join("|")).sort()]);
  const prices = (q: typeof quote) => JSON.stringify([`${q.subtotal}|${q.vatAmount}|${q.freightAmount}|${q.freightVatAmount}`,
    q.items.map((item) => `${item.rfqItemId}|${item.unitPrice}`).sort()]);
  const unseenChange = quotes.some((earlier) => goodsAndTerms(earlier) !== goodsAndTerms(quote)
    || (earlier.total.equals(quote.total) && prices(earlier) !== prices(quote)));
  if (unseenChange || !appQuoteLineNotes(requested, quote)) throw new Error(PORTAL_ONLY_QUOTE);
}

/**
 * A personal decision that names no quote, which is all the mobile app sends.
 * With one open supplier quote it can only mean that quote.
 */
async function decidePersonalInvitedRfq(tx: Prisma.TransactionClient, input: {
  rfqId: string; buyerId: string; decision: "ACCEPTED" | "REJECTED"; expectedQuoteVersion: number;
}) {
  // The lock submitSupplierQuote and awards take: no quote arrives between these checks and the decision.
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`rfq-award:${input.rfqId}`}))`);
  const rfq = await tx.rFQRequest.findUniqueOrThrow({
    where: { id: input.rfqId },
    select: { rfqNumber: true, status: true, quoteVersion: true, acceptedQuoteId: true },
  });
  const sameVersion = rfq.quoteVersion === input.expectedQuoteVersion;
  if (input.decision === "ACCEPTED" && rfq.acceptedQuoteId && sameVersion) {
    // A retry of this call only if the app could have made it, with one live quote on the request.
    const live = await tx.rFQQuote.count({ where: { rfqId: input.rfqId, status: { in: ["SUBMITTED", "ACCEPTED", "REJECTED"] } } });
    if (live !== 1) throw new Error("Another supplier quote has already been accepted");
    return;
  }
  if (!["QUOTED", "NEGOTIATING"].includes(rfq.status)) {
    throw new Error("Only quoted RFQs can be accepted or rejected");
  }
  if (!sameVersion) throw new Error("Quote changed since it was viewed; review the latest quote before deciding");

  const open = await tx.rFQQuote.findMany({
    where: { rfqId: input.rfqId, status: "SUBMITTED" },
    select: { id: true, sellerId: true, commercialFingerprint: true, seller: { select: { userId: true } } },
    take: 2,
  });
  if (open.length > 1) {
    throw new Error("This request has quotes from more than one supplier. Open it in the buyer portal to compare them and accept one.");
  }
  const quote = open[0];
  if (!quote) throw new Error(EXPLICIT_AWARD_REQUIRED);

  if (input.decision === "ACCEPTED") {
    await assertAppCanShow(tx, input.rfqId, quote.id);
    await awardPersonalQuote(tx, {
      rfqId: input.rfqId, quoteId: quote.id, buyerId: input.buyerId, expectedFingerprint: quote.commercialFingerprint,
    });
    return;
  }

  await tx.rFQQuote.update({ where: { id: quote.id }, data: { status: "REJECTED" } });
  await tx.rFQRequest.update({ where: { id: input.rfqId }, data: { status: "REJECTED" } });
  await tx.rFQSupplierInvitation.updateMany({
    where: { rfqId: input.rfqId, status: { in: ["INVITED", "VIEWED", "QUOTED"] } },
    data: { status: "CLOSED", closedAt: new Date() },
  });
  await tx.auditLog.create({ data: {
    actorId: input.buyerId, sellerId: quote.sellerId, entityType: "RFQQuote", entityId: quote.id, action: AuditAction.REJECT,
    before: { status: "SUBMITTED" }, after: { status: "REJECTED", rfqId: input.rfqId, personal: true },
  } });
  await tx.notification.create({ data: {
    userId: quote.seller.userId, type: "RFQ", titleEn: "Personal quote declined", bodyEn: `${rfq.rfqNumber} has been declined.`,
    data: { rfqId: input.rfqId, quoteId: quote.id },
  } });
}

/** Buyer decision on a quoted RFQ. */
export async function decideRFQ(opts: {
  rfqId: string;
  buyerId: string;
  companyId?: string;
  decision: "ACCEPTED" | "REJECTED";
  expectedQuoteVersion: number;
}) {
  if (!Number.isInteger(opts.expectedQuoteVersion) || opts.expectedQuoteVersion < 0) {
    throw new Error("Expected quote version is required");
  }
  return db.$transaction(async (tx) => {
    // Company scope is not authority to decide: same rule as a supplier award.
    const actor = opts.companyId
      ? await requireCurrentCompanyActor(tx, { companyId: opts.companyId, actorId: opts.buyerId }, ["COMPANY_ADMIN", "COMPANY_BUYER"])
      : null;
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`rfq-claim:${opts.rfqId}`}))`,
    );
    const rfq = await tx.rFQRequest.findFirst({
      where: {
        id: opts.rfqId,
        ...buyerRfqScope(opts),
      },
      select: { id: true, buyerId: true, status: true, quoteVersion: true, totalQuoted: true, invitations: { take: 1, select: { id: true } } },
    });
    if (!rfq) throw new Error("RFQ not found");
    if (actor?.role === "COMPANY_BUYER" && rfq.buyerId !== opts.buyerId) {
      throw new Error("Only a company admin may decide another buyer's RFQ");
    }
    // Invited RFQs decide on an immutable supplier revision. A company award
    // creates a PO, so it must name the quote and go through acceptSupplierQuote.
    if (rfq.invitations.length) {
      if (opts.companyId) throw new Error(EXPLICIT_AWARD_REQUIRED);
      await decidePersonalInvitedRfq(tx, opts);
      return tx.rFQRequest.findUniqueOrThrow({ where: { id: rfq.id } });
    }
    if (!["QUOTED", "NEGOTIATING"].includes(rfq.status)) {
      throw new Error("Only quoted RFQs can be accepted or rejected");
    }
    if (rfq.quoteVersion !== opts.expectedQuoteVersion) {
      throw new Error("Quote changed since it was viewed; review the latest quote before deciding");
    }

    const decided = await tx.rFQRequest.updateMany({
      where: { id: rfq.id, status: rfq.status, quoteVersion: opts.expectedQuoteVersion },
      data: { status: opts.decision },
    });
    if (decided.count !== 1) throw new Error("RFQ changed concurrently; reload and retry");
    await tx.auditLog.create({
      data: {
        actorId: opts.buyerId,
        entityType: "RFQRequest",
        entityId: opts.rfqId,
        action: opts.decision === "ACCEPTED" ? AuditAction.APPROVE : AuditAction.REJECT,
        before: {
          status: rfq.status,
          quoteVersion: rfq.quoteVersion,
          totalQuoted: rfq.totalQuoted == null ? null : Number(rfq.totalQuoted),
        },
        after: {
          status: opts.decision,
          acceptedQuoteVersion: opts.decision === "ACCEPTED" ? rfq.quoteVersion : undefined,
          totalQuoted: rfq.totalQuoted == null ? null : Number(rfq.totalQuoted),
        },
      },
    });
    return tx.rFQRequest.findUniqueOrThrow({ where: { id: rfq.id } });
  });
}

// ─── SELLER SIDE ──────────────────────────────────────────────────────────────

/**
 * Statuses in which an unclaimed legacy RFQ is still open to a seller quote.
 * submitQuote is the only writer of RFQRequest.sellerId, and it moves the row
 * to QUOTED in the same update, so "claimed and still in one of these" is
 * empty by construction — which is why the claimed arm below has no status.
 */
export const UNASSIGNED_RFQ_OPEN_STATUSES = ["SUBMITTED", "UNDER_REVIEW"] as const satisfies readonly RFQStatus[];

/**
 * The legacy seller inbox predicate: excludes personal and invitation RFQs.
 * Includes open unclaimed legacy requests, plus every legacy RFQ this seller has claimed (whatever its status
 * now, so a quoted or accepted one stays reachable). getRFQsForSeller lists
 * with it and getSellerDashboard (services/products.ts) counts with it, so
 * the badge can never disagree with the list it opens onto.
 */
export function SELLER_RFQ_INBOX_WHERE(sellerId: string): Prisma.RFQRequestWhereInput {
  return {
    isPersonal: false,
    invitations: { none: {} },
    OR: [
      { status: { in: [...UNASSIGNED_RFQ_OPEN_STATUSES] }, sellerId: null },
      { sellerId },
    ],
  };
}

/**
 * Inbox page size. getSellerDashboard counts every row the predicate matches,
 * so the list can lag the badge once a seller has more than this; the page
 * compares its row count against this constant to say when it was cut.
 */
export const SELLER_RFQ_INBOX_LIMIT = 50;

/**
 * How many of a seller's own quoted RFQs the quote-history list returns. The
 * route's `take` and the page's "showing the newest N" notice read this same
 * constant: a page that names a different number than the query used would be
 * telling the seller their whole record is on screen when it is not.
 */
export const SELLER_QUOTE_HISTORY_LIMIT = 100;

/** Legacy RFQs only: open + unassigned, or already assigned to this seller. */
export async function getRFQsForSeller(sellerId: string) {
  return db.rFQRequest.findMany({
    where: SELLER_RFQ_INBOX_WHERE(sellerId),
    orderBy: { createdAt: "desc" },
    take: SELLER_RFQ_INBOX_LIMIT,
    include: {
      items: true,
      company: { select: { nameEn: true } },
    },
  });
}

export interface SubmitQuoteInput {
  rfqId: string;
  sellerId: string;
  actorId: string;
  items: Array<{ itemId: string; unitQuoted: number }>;
  notes?: string;
  afterActorLock?: () => Promise<void>;
}

/** Seller submits unit prices for an open RFQ; totals are computed server-side. */
export async function submitQuote(input: SubmitQuoteInput) {
  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, "quotes.submit");
    await input.afterActorLock?.();
    // Only one seller can claim an unassigned RFQ. The lock also serializes a
    // seller's own re-quotes so item prices, aggregate total and audit agree.
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`rfq-claim:${input.rfqId}`}))`,
    );

    const rfq = await tx.rFQRequest.findUnique({
      where: { id: input.rfqId },
      include: { items: true, invitations: { take: 1, select: { id: true } } },
    });
    if (!rfq) throw new Error("RFQ not found");
    if (rfq.isPersonal || rfq.invitations.length) throw new Error("An invitation-scoped supplier quote is required");
    if (rfq.sellerId && rfq.sellerId !== input.sellerId) {
      throw new Error("This RFQ is assigned to another seller");
    }
    if (!["SUBMITTED", "UNDER_REVIEW", "QUOTED", "NEGOTIATING"].includes(rfq.status)) {
      throw new Error("This RFQ is no longer open for quotes");
    }

    const itemMap = new Map(rfq.items.map((i) => [i.id, i]));
    const quotedItemIds = new Set(input.items.map((quoted) => quoted.itemId));
    if (
      input.items.length !== rfq.items.length ||
      quotedItemIds.size !== input.items.length ||
      rfq.items.some((item) => !quotedItemIds.has(item.id))
    ) {
      throw new Error("Quote must contain each RFQ item exactly once");
    }
    for (const quoted of input.items) {
      if (!itemMap.has(quoted.itemId)) throw new Error("Quoted item does not belong to this RFQ");
      if (!Number.isFinite(quoted.unitQuoted) || quoted.unitQuoted <= 0) {
        throw new Error("Quoted unit prices must be positive");
      }
    }

    const quotedByItemId = new Map(input.items.map((quoted) => [quoted.itemId, quoted.unitQuoted]));
    const canonicalQuote = rfq.items.map((item) => ({
      item,
      unitQuoted: quotedByItemId.get(item.id)!,
    }));
    const totalQuoted = canonicalQuote.reduce((sum, quoted) => {
      return sum + quoted.unitQuoted * quoted.item.quantity;
    }, 0);
    if (!Number.isFinite(totalQuoted)) throw new Error("Quoted total is invalid");

    const nextQuoteVersion = rfq.quoteVersion + 1;
    const claimed = await tx.rFQRequest.updateMany({
      where: {
        id: input.rfqId,
        status: rfq.status,
        quoteVersion: rfq.quoteVersion,
        OR: [{ sellerId: null }, { sellerId: input.sellerId }],
      },
      data: {
        sellerId: input.sellerId,
        status: "QUOTED",
        quoteVersion: nextQuoteVersion,
        totalQuoted,
      },
    });
    if (claimed.count !== 1) throw new Error("This RFQ is assigned to another seller");
    for (const quoted of canonicalQuote) {
      await tx.rFQItem.update({ where: { id: quoted.item.id }, data: { unitQuoted: quoted.unitQuoted } });
    }
    // RFQ notes are the buyer's requirements; seller commentary belongs to
    // the attributed RFQ conversation and commits with this quote revision.
    const sellerNote = input.notes?.trim();
    if (sellerNote) {
      await tx.message.create({
        data: {
          rfqId: input.rfqId,
          senderId: input.actorId,
          senderType: "SELLER",
          body: sellerNote,
        },
      });
    }
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: input.sellerId,
        entityType: "RFQRequest",
        entityId: input.rfqId,
        action: AuditAction.UPDATE,
        before: {
          status: rfq.status,
          quoteVersion: rfq.quoteVersion,
          totalQuoted: rfq.totalQuoted == null ? null : Number(rfq.totalQuoted),
        },
        after: { status: "QUOTED", quoteVersion: nextQuoteVersion, totalQuoted },
      },
    });
    const updated = await tx.rFQRequest.findUniqueOrThrow({ where: { id: input.rfqId } });
    return updated;
  });
}

// ─── MULTI-SUPPLIER QUOTE FOUNDATION ──────────────────────────────────────────

export interface SubmitSupplierQuoteLineInput {
  rfqItemId: string;
  productId: string;
  variantId?: string;
  unitPrice: number;
  vatRate: number;
}

export interface SubmitSupplierQuoteInput {
  rfqId: string;
  sellerId: string;
  actorId: string;
  submissionKey: string;
  items: SubmitSupplierQuoteLineInput[];
  freightAmount: number;
  freightVatRate: number;
  validUntil: Date;
  leadTimeDays: number;
  paymentTermsDays: number;
  notes?: string;
  /** Deterministic seam after authorization and RFQ locks are held. */
  afterLocks?: () => Promise<void>;
}

export interface AcceptSupplierQuoteInput {
  rfqId: string;
  quoteId: string;
  companyId: string;
  actorId: string;
  expectedFingerprint: string;
  deliverySiteId?: string;
  /** Deterministic seam proving acceptance, PO, audit and notifications roll back together. */
  faultAfterPurchaseOrderCreate?: () => void;
}

const decimalMoney = (value: Prisma.Decimal) => value.toDecimalPlaces(2);
const decimalRate = (value: number, label: string) => {
  if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error(`${label} must be between 0 and 100`);
  return new Prisma.Decimal(value).toDecimalPlaces(2);
};
const decimalAmount = (value: number, label: string, allowZero = true) => {
  if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
    throw new Error(`${label} must be ${allowZero ? "non-negative" : "positive"}`);
  }
  const amount = new Prisma.Decimal(value).toDecimalPlaces(4);
  if (!allowZero && amount.isZero()) throw new Error(`${label} must be positive at stored precision`);
  return amount;
};

function stableQuoteValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableQuoteValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, stableQuoteValue(item)]),
    );
  }
  return value;
}

/** Canonical request identity used for seller-scoped retry safety. */
export function supplierQuoteRequestFingerprint(input: Omit<SubmitSupplierQuoteInput, "afterLocks">): string {
  const canonical = JSON.stringify(stableQuoteValue({
    rfqId: input.rfqId,
    sellerId: input.sellerId,
    items: input.items.map((item) => ({
      rfqItemId: item.rfqItemId,
      productId: item.productId,
      variantId: item.variantId ?? null,
      unitPrice: decimalAmount(item.unitPrice, "Quoted unit price", false).toNumber(),
      vatRate: decimalRate(item.vatRate, "Quoted VAT rate").toNumber(),
    })).sort((left, right) => left.rfqItemId.localeCompare(right.rfqItemId)),
    freightAmount: decimalMoney(decimalAmount(input.freightAmount, "Freight amount")).toNumber(),
    freightVatRate: decimalRate(input.freightVatRate, "Freight VAT rate").toNumber(),
    validUntil: input.validUntil.toISOString(),
    leadTimeDays: input.leadTimeDays,
    paymentTermsDays: input.paymentTermsDays,
    notes: input.notes?.trim() || null,
  }));
  return bytesToHex(sha256(new TextEncoder().encode(canonical)));
}

function validateSupplierQuoteInput(input: SubmitSupplierQuoteInput) {
  const submissionKey = input.submissionKey.trim();
  if (!submissionKey || submissionKey.length > 200) throw new Error("A bounded quote submission key is required");
  if (!input.items.length || input.items.length > 50) throw new Error("A quote must contain between 1 and 50 lines");
  if (!(input.validUntil instanceof Date) || Number.isNaN(input.validUntil.getTime())) throw new Error("Quote validity is required");
  if (!Number.isInteger(input.leadTimeDays) || input.leadTimeDays < 0 || input.leadTimeDays > 3650) {
    throw new Error("Lead time must be a whole number of days between 0 and 3650");
  }
  if (!Number.isInteger(input.paymentTermsDays) || input.paymentTermsDays < 0 || input.paymentTermsDays > 3650) {
    throw new Error("Payment terms must be a whole number of days between 0 and 3650");
  }
  if (input.notes && input.notes.trim().length > 2000) throw new Error("Quote notes are limited to 2000 characters");
  decimalAmount(input.freightAmount, "Freight amount");
  decimalRate(input.freightVatRate, "Freight VAT rate");
  for (const item of input.items) {
    decimalAmount(item.unitPrice, "Quoted unit price", false);
    decimalRate(item.vatRate, "Quoted VAT rate");
  }
  return submissionKey;
}

/**
 * Submit an immutable quote revision for an explicitly invited seller.
 * A retry with the same seller/key/fingerprint returns the original revision;
 * reusing the key for different terms is rejected.
 */
export async function submitSupplierQuote(input: SubmitSupplierQuoteInput) {
  const submissionKey = validateSupplierQuoteInput(input);
  const requestFingerprint = supplierQuoteRequestFingerprint({ ...input, submissionKey });

  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, "quotes.submit");
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`rfq-award:${input.rfqId}`}))`);
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`rfq-quote:${input.rfqId}:${input.sellerId}`}))`);
    await input.afterLocks?.();

    const replay = await tx.rFQQuote.findUnique({
      where: { sellerId_submissionKey: { sellerId: input.sellerId, submissionKey } },
      include: { items: true },
    });
    if (replay) {
      assertMatchingIdempotencyFingerprint(replay.requestFingerprint, requestFingerprint);
      return replay;
    }

    const invitation = await tx.rFQSupplierInvitation.findUnique({
      where: { rfqId_sellerId: { rfqId: input.rfqId, sellerId: input.sellerId } },
      include: { rfq: { include: { items: true } } },
    });
    if (!invitation || ["DECLINED", "CLOSED"].includes(invitation.status)) {
      throw new Error("An open supplier invitation is required");
    }
    const rfq = invitation.rfq;
    if (!rfq.companyId && (!rfq.isPersonal || !invitation.isBuyerInitiated || invitation.invitedById !== rfq.buyerId || rfq.creationKey)) {
      throw new Error("A buyer-initiated personal invitation is required");
    }
    if (!["SUBMITTED", "UNDER_REVIEW", "QUOTED", "NEGOTIATING"].includes(rfq.status) || rfq.acceptedQuoteId) {
      throw new Error("This RFQ is no longer open for supplier quotes");
    }
    const now = new Date();
    if (rfq.expiresAt && rfq.expiresAt <= now) throw new Error("This RFQ has expired");
    if (rfq.responseDueAt && rfq.responseDueAt <= now) throw new Error("The supplier response deadline has passed");
    if (input.validUntil <= now) throw new Error("Quote validity must end in the future");

    const requestedById = new Map(rfq.items.map((item) => [item.id, item]));
    const quotedIds = new Set(input.items.map((item) => item.rfqItemId));
    if (input.items.length !== rfq.items.length || quotedIds.size !== input.items.length
      || rfq.items.some((item) => !quotedIds.has(item.id))) {
      throw new Error("Quote must contain each RFQ item exactly once");
    }

    await lockProductCommercialRows(tx, input.items.map((item) => item.productId));
    const products = await tx.product.findMany({
      where: { id: { in: [...new Set(input.items.map((item) => item.productId))] } },
      include: { variants: true },
    });
    const productById = new Map(products.map((product) => [product.id, product]));
    let subtotal = new Prisma.Decimal(0);
    let vatAmount = new Prisma.Decimal(0);
    const itemData = input.items.map((line) => {
      const requested = requestedById.get(line.rfqItemId);
      if (!requested) throw new Error("Quoted item does not belong to this RFQ");
      const product = productById.get(line.productId);
      if (!product || product.sellerId !== input.sellerId || product.deletedAt || product.status !== "ACTIVE" || !product.isB2BEnabled) {
        throw new Error("Every quote line must map to an active B2B product owned by the invited seller");
      }
      assertRequiredVariantSelection(product.nameEn, product.variants, line.variantId);
      const variant = line.variantId ? product.variants.find((candidate) => candidate.id === line.variantId) : undefined;
      if (line.variantId && (!variant || !variant.isActive)) throw new Error("Quoted variant is not active on the mapped product");
      const unitPrice = decimalAmount(line.unitPrice, "Quoted unit price", false);
      const vatRate = decimalRate(line.vatRate, "Quoted VAT rate");
      const lineSubtotal = decimalMoney(unitPrice.mul(requested.quantity));
      const lineVatAmount = decimalMoney(lineSubtotal.mul(vatRate).div(100));
      subtotal = subtotal.add(lineSubtotal);
      vatAmount = vatAmount.add(lineVatAmount);
      return {
        rfqItemId: requested.id,
        productId: product.id,
        variantId: variant?.id,
        sku: variant?.sku ?? product.sku,
        nameEn: variant?.nameEn ?? product.nameEn,
        quantity: requested.quantity,
        unitPrice,
        vatRate,
        lineSubtotal,
        lineVatAmount,
        lineTotal: lineSubtotal.add(lineVatAmount),
      };
    });

    subtotal = decimalMoney(subtotal);
    vatAmount = decimalMoney(vatAmount);
    const freightAmount = decimalMoney(decimalAmount(input.freightAmount, "Freight amount"));
    const freightVatRate = decimalRate(input.freightVatRate, "Freight VAT rate");
    const freightVatAmount = decimalMoney(freightAmount.mul(freightVatRate).div(100));
    const total = subtotal.add(vatAmount).add(freightAmount).add(freightVatAmount);
    if (total.greaterThan("999999999999.99")) throw new Error("Quoted total exceeds the supported commercial limit");

    const latest = await tx.rFQQuote.findFirst({
      where: { invitationId: invitation.id },
      orderBy: { revision: "desc" },
      select: { id: true, revision: true, status: true },
    });
    const revision = (latest?.revision ?? 0) + 1;
    const commercialFingerprint = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(stableQuoteValue({
      rfqId: rfq.id,
      sellerId: input.sellerId,
      revision,
      currency: rfq.currency,
      subtotal: subtotal.toFixed(2),
      vatAmount: vatAmount.toFixed(2),
      freightAmount: freightAmount.toFixed(2),
      freightVatRate: freightVatRate.toFixed(2),
      freightVatAmount: freightVatAmount.toFixed(2),
      total: total.toFixed(2),
      validUntil: input.validUntil.toISOString(),
      leadTimeDays: input.leadTimeDays,
      paymentTermsDays: input.paymentTermsDays,
      items: itemData.map((item) => ({
        rfqItemId: item.rfqItemId,
        productId: item.productId,
        variantId: item.variantId ?? null,
        quantity: item.quantity,
        unitPrice: item.unitPrice.toFixed(4),
        vatRate: item.vatRate.toFixed(2),
      })).sort((left, right) => left.rfqItemId.localeCompare(right.rfqItemId)),
    })))));

    const draft = await tx.rFQQuote.create({
      data: {
        invitationId: invitation.id,
        rfqId: rfq.id,
        sellerId: input.sellerId,
        revision,
        status: "DRAFT",
        currency: rfq.currency,
        subtotal,
        vatAmount,
        freightAmount,
        freightVatRate,
        freightVatAmount,
        total,
        validUntil: input.validUntil,
        leadTimeDays: input.leadTimeDays,
        paymentTermsDays: input.paymentTermsDays,
        notes: input.notes?.trim() || null,
        commercialFingerprint,
        submissionKey,
        requestFingerprint,
        submittedById: input.actorId,
        items: { create: itemData },
      },
    });
    if (latest?.status === "SUBMITTED") {
      await tx.rFQQuote.update({
        where: { id: latest.id },
        data: { status: "SUPERSEDED", supersededById: draft.id },
      });
    }
    const submitted = await tx.rFQQuote.update({
      where: { id: draft.id },
      data: { status: "SUBMITTED", submittedAt: now },
      include: { items: true },
    });
    await tx.rFQSupplierInvitation.update({
      where: { id: invitation.id },
      data: { status: "QUOTED", respondedAt: invitation.respondedAt ?? now },
    });
    if (!rfq.companyId || ["SUBMITTED", "UNDER_REVIEW", "NEGOTIATING"].includes(rfq.status)) {
      await tx.rFQRequest.update({ where: { id: rfq.id }, data: { status: "QUOTED", ...(!rfq.companyId ? { quoteVersion: { increment: 1 } } : {}) } });
    }
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: input.sellerId,
        companyId: rfq.companyId,
        entityType: "RFQQuote",
        entityId: submitted.id,
        action: AuditAction.CREATE,
        after: {
          rfqId: rfq.id,
          invitationId: invitation.id,
          revision,
          currency: rfq.currency,
          total: total.toFixed(2),
          commercialFingerprint,
          supersededQuoteId: latest?.status === "SUBMITTED" ? latest.id : null,
        },
      },
    });
    await tx.notification.create({
      data: {
        userId: rfq.buyerId,
        type: "RFQ",
        titleEn: "Supplier quote received",
        bodyEn: `A supplier submitted revision ${revision} for ${rfq.rfqNumber}.`,
        data: { rfqId: rfq.id, quoteId: submitted.id, revision },
      },
    });
    return submitted;
  });
}

/** Atomically award one immutable quote and create its governed commercial PO snapshot. */
export async function acceptSupplierQuote(input: AcceptSupplierQuoteInput) {
  if (!/^[a-f0-9]{64}$/i.test(input.expectedFingerprint)) throw new Error("Expected quote fingerprint is required");
  return db.$transaction(async (tx) => {
    await lockCompanyApprovalRows(tx, [input.companyId]);
    const companyActor = await requireCurrentCompanyActor(tx, input, ["COMPANY_ADMIN", "COMPANY_BUYER"]);
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`rfq-award:${input.rfqId}`}))`);

    const quote = await tx.rFQQuote.findFirst({
      where: { id: input.quoteId, rfqId: input.rfqId, rfq: { companyId: input.companyId } },
      include: {
        items: true,
        invitation: { select: { id: true, status: true } },
        seller: { select: { id: true, userId: true } },
        rfq: {
          include: {
            items: { select: { id: true, quantity: true } },
            invitations: { include: { seller: { select: { id: true, userId: true } } } },
          },
        },
      },
    });
    if (!quote) throw new Error("Supplier quote not found");
    if (companyActor.role === "COMPANY_BUYER" && quote.rfq.buyerId !== input.actorId) {
      throw new Error("Only a company admin may award another buyer's RFQ");
    }
    assertMatchingIdempotencyFingerprint(quote.commercialFingerprint, input.expectedFingerprint);

    if (quote.rfq.acceptedQuoteId) {
      if (quote.rfq.acceptedQuoteId !== quote.id) throw new Error("Another supplier quote has already been accepted");
      const existing = await tx.purchaseOrder.findUnique({
        where: { sourceRfqQuoteId: quote.id }, include: { items: true },
      });
      if (!existing) throw new Error("Accepted quote is missing its purchase order");
      if (input.deliverySiteId !== undefined && input.deliverySiteId !== existing.deliverySiteId) {
        throw new Error("Purchase order delivery site is already fixed");
      }
      return { quote, purchaseOrder: existing };
    }
    await lockUserCommerceRows(tx, [input.actorId, quote.rfq.buyerId]);
    await requireCurrentCompanyActor(tx, input, ["COMPANY_ADMIN", "COMPANY_BUYER"]);
    const requester = await requireCurrentCompanyActor(tx, { companyId: input.companyId, actorId: quote.rfq.buyerId });
    const spendLimit = requester.spendLimit == null ? null : Number(requester.spendLimit);
    const evidence = await quoteApprovalEvidence(tx, quote.id, spendLimit, quote.rfq.requiredBy);
    const autoApproved = !evidence.policy && spendLimit != null && spendLimit >= Number(quote.total);
    const deliverySite = await resolveDeliverySite(tx, input.companyId, input.deliverySiteId);
    const now = await validateSupplierAward(tx, quote);

    const accepted = await tx.rFQQuote.updateMany({
      where: { id: quote.id, status: "SUBMITTED" },
      data: { status: "ACCEPTED", acceptedById: input.actorId, acceptedAt: now },
    });
    if (accepted.count !== 1) throw new Error("Supplier quote changed concurrently; reload and retry");
    await tx.rFQRequest.update({
      where: { id: quote.rfqId },
      data: { status: "ACCEPTED", acceptedQuoteId: quote.id },
    });
    await tx.rFQQuote.updateMany({
      where: { rfqId: quote.rfqId, id: { not: quote.id }, status: "SUBMITTED" },
      data: { status: "REJECTED" },
    });
    await tx.rFQSupplierInvitation.updateMany({
      where: { rfqId: quote.rfqId, status: { in: ["INVITED", "VIEWED", "QUOTED"] } },
      data: { status: "CLOSED", closedAt: now },
    });

    const purchaseOrder = await tx.purchaseOrder.create({
      data: {
        poNumber: `PO-RFQ-${quote.id}`,
        companyId: input.companyId,
        requesterId: quote.rfq.buyerId,
        status: autoApproved ? "APPROVED" : "PENDING_APPROVAL",
        approvalSnapshot: evidence.snapshot,
        approvedCommercialFingerprint: evidence.commercialFingerprint,
        approvalVersion: 1,
        approvedAt: autoApproved ? now : null,
        deliverySiteId: input.deliverySiteId,
        deliverySite,
        currency: quote.currency,
        subtotal: quote.subtotal,
        vatAmount: quote.vatAmount,
        freightAmount: quote.freightAmount,
        freightVatRate: quote.freightVatRate,
        freightVatAmount: quote.freightVatAmount,
        total: quote.total,
        sourceRfqQuoteId: quote.id,
        requiredDate: quote.rfq.requiredBy,
        notes: quote.notes,
        items: {
          create: quote.items.map((line) => ({
            productId: line.productId,
            variantId: line.variantId,
            sellerId: quote.sellerId,
            sku: line.sku,
            nameEn: line.nameEn,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            vatRate: line.vatRate,
            lineSubtotal: line.lineSubtotal,
            sourceRfqQuoteItemId: line.id,
            priceExplanation: {
              source: "RFQ_QUOTE",
              rfqId: quote.rfqId,
              quoteId: quote.id,
              quoteRevision: quote.revision,
              commercialFingerprint: quote.commercialFingerprint,
            },
          })),
        },
      },
      include: { items: true },
    });
    input.faultAfterPurchaseOrderCreate?.();
    // Prisma < 6.3 reports success when COMMIT fails here, so run the deferred line-completeness rule now.
    await tx.$executeRaw`SET CONSTRAINTS "PurchaseOrder_quote_lines_complete_guard" IMMEDIATE`;

    await tx.auditLog.createMany({ data: [
      {
        actorId: input.actorId,
        sellerId: quote.sellerId,
        companyId: input.companyId,
        entityType: "RFQQuote",
        entityId: quote.id,
        action: AuditAction.APPROVE,
        before: { status: quote.status },
        after: {
          status: "ACCEPTED", rfqId: quote.rfqId, revision: quote.revision,
          commercialFingerprint: quote.commercialFingerprint, purchaseOrderId: purchaseOrder.id,
        },
      },
      {
        actorId: input.actorId,
        sellerId: quote.sellerId,
        companyId: input.companyId,
        entityType: "PurchaseOrder",
        entityId: purchaseOrder.id,
        action: AuditAction.CREATE,
        after: {
          status: purchaseOrder.status, sourceRfqQuoteId: quote.id, currency: quote.currency,
          total: quote.total.toFixed(2), commercialFingerprint: quote.commercialFingerprint,
        },
      },
    ] });

    const notificationUsers = new Set(quote.rfq.invitations.map((invitation) => invitation.seller.userId));
    notificationUsers.add(quote.rfq.buyerId);
    await tx.notification.createMany({
      data: [...notificationUsers].map((userId) => {
        const winner = userId === quote.seller.userId;
        const buyer = userId === quote.rfq.buyerId;
        return {
          userId,
          type: "RFQ" as const,
          titleEn: winner ? "Your quote was accepted" : buyer ? "Purchase order created" : "RFQ closed",
          bodyEn: winner
            ? `${quote.rfq.rfqNumber} was awarded to your company.`
            : buyer
              ? `${quote.rfq.rfqNumber} was awarded and a purchase order is ready for approval or placement.`
              : `${quote.rfq.rfqNumber} has been awarded and closed.`,
          data: winner
            ? { rfqId: quote.rfqId, quoteId: quote.id, purchaseOrderId: purchaseOrder.id }
            : buyer
              ? { rfqId: quote.rfqId, purchaseOrderId: purchaseOrder.id }
              : { rfqId: quote.rfqId, status: "CLOSED" },
        };
      }),
    });

    const finalQuote = await tx.rFQQuote.findUniqueOrThrow({ where: { id: quote.id }, include: { items: true } });
    return { quote: finalQuote, purchaseOrder };
  });
}

// Shared commercial checks; the personal caller has no company or PO capability.
type AwardQuote = Prisma.RFQQuoteGetPayload<{ include: {
  items: true; invitation: true; seller: true; rfq: { include: { items: true } };
} }>;
async function validateSupplierAward(tx: Prisma.TransactionClient, quote: {
  status: AwardQuote["status"]; validUntil: Date; sellerId: string;
  items: AwardQuote["items"];
  invitation: Pick<AwardQuote["invitation"], "status">;
  rfq: Pick<AwardQuote["rfq"], "status" | "expiresAt" | "awardByAt"> & { items: Array<{ id: string; quantity: number }> };
}) {
  const now = new Date();
  if (!["QUOTED", "NEGOTIATING"].includes(quote.rfq.status)) {
    throw new Error("This RFQ is no longer open for a supplier award");
  }
  if (quote.status !== "SUBMITTED") throw new Error("Only a submitted supplier quote can be accepted");
  if (quote.invitation.status !== "QUOTED") throw new Error("The supplier invitation is no longer awardable");
  if (quote.validUntil <= now) throw new Error("This supplier quote has expired");
  if (quote.rfq.expiresAt && quote.rfq.expiresAt <= now) throw new Error("This RFQ has expired");
  if (quote.rfq.awardByAt && quote.rfq.awardByAt <= now) throw new Error("The RFQ award deadline has passed");
  // Under the seller fence, so a suspension cannot land between this and commit.
  await lockSellerCommercialRows(tx, [quote.sellerId]);
  if (!await tx.sellerProfile.count({ where: { ...TRADING_SELLER_WHERE, id: quote.sellerId } })) {
    throw new Error("The quoted seller is no longer active");
  }
  const currentRequirementById = new Map(quote.rfq.items.map((item) => [item.id, item.quantity]));
  if (quote.items.length !== quote.rfq.items.length
    || quote.items.some((item) => currentRequirementById.get(item.rfqItemId) !== item.quantity)) {
    throw new Error("RFQ requirements changed after this quote was submitted");
  }

  await lockProductCommercialRows(tx, quote.items.map((item) => item.productId));
  const currentProducts = await tx.product.findMany({
    where: { id: { in: quote.items.map((item) => item.productId) } },
    include: { variants: true },
  });
  const currentById = new Map(currentProducts.map((product) => [product.id, product]));
  for (const line of quote.items) {
    const product = currentById.get(line.productId);
    const variant = line.variantId ? product?.variants.find((candidate) => candidate.id === line.variantId) : undefined;
    if (!product || product.sellerId !== quote.sellerId || product.deletedAt || product.status !== "ACTIVE" || !product.isB2BEnabled
      || (line.variantId && (!variant || !variant.isActive))) {
      throw new Error("A mapped seller product is no longer available for this quote");
    }
  }

  return now;
}

/** Owner-only personal award. Records the immutable winner; never creates a PO. */
export async function acceptPersonalSupplierQuote(input: {
  rfqId: string; quoteId: string; buyerId: string; expectedFingerprint: string;
}) {
  if (!/^[a-f0-9]{64}$/i.test(input.expectedFingerprint)) throw new Error("Expected quote fingerprint is required");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`rfq-award:${input.rfqId}`}))`);
    return awardPersonalQuote(tx, input);
  });
}

/** The personal award itself. The caller holds the `rfq-award:` lock. */
async function awardPersonalQuote(tx: Prisma.TransactionClient, input: {
  rfqId: string; quoteId: string; buyerId: string; expectedFingerprint: string;
}) {
  const quote = await tx.rFQQuote.findFirst({
    where: { id: input.quoteId, rfqId: input.rfqId, rfq: { buyerId: input.buyerId, companyId: null, creationKey: null, isPersonal: true },
      invitation: { isBuyerInitiated: true, invitedById: input.buyerId } },
    include: { items: true, seller: true, invitation: true, rfq: { include: { items: true } } },
  });
  if (!quote) throw new Error("Supplier quote not found");
  assertMatchingIdempotencyFingerprint(quote.commercialFingerprint, input.expectedFingerprint);
  if (quote.rfq.acceptedQuoteId) {
    if (quote.rfq.acceptedQuoteId !== quote.id) throw new Error("Another supplier quote has already been accepted");
    return quote;
  }
  const now = await validateSupplierAward(tx, quote);
  const accepted = await tx.rFQQuote.update({ where: { id: quote.id },
    data: { status: "ACCEPTED", acceptedById: input.buyerId, acceptedAt: now }, include: { items: true } });
  await tx.rFQRequest.update({ where: { id: input.rfqId }, data: { status: "ACCEPTED", acceptedQuoteId: quote.id } });
  await tx.rFQQuote.updateMany({ where: { rfqId: input.rfqId, id: { not: quote.id }, status: "SUBMITTED" }, data: { status: "REJECTED" } });
  await tx.rFQSupplierInvitation.updateMany({ where: { rfqId: input.rfqId, status: { in: ["INVITED", "VIEWED", "QUOTED"] } }, data: { status: "CLOSED", closedAt: now } });
  await tx.auditLog.create({ data: {
    actorId: input.buyerId, sellerId: quote.sellerId, entityType: "RFQQuote", entityId: quote.id, action: AuditAction.APPROVE,
    before: { status: quote.status }, after: { status: "ACCEPTED", rfqId: input.rfqId, commercialFingerprint: quote.commercialFingerprint, personal: true },
  } });
  await tx.notification.createMany({ data: [input.buyerId, quote.seller.userId].map((userId) => ({
    userId, type: "RFQ" as const, titleEn: "Personal quote accepted", bodyEn: `${quote.rfq.rfqNumber} has been accepted.`, data: { rfqId: input.rfqId, quoteId: quote.id },
  })) });
  return accepted;
}
