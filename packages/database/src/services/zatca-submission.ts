/**
 * Sending signed documents to ZATCA: clearance for standard, reporting for
 * simplified. A document is claimed with a short lease, so one caller sends it
 * at a time, and every outcome is saved with a write that applies only if the
 * document is still where that caller left it. The signed bytes are sent
 * unchanged, however often.
 *
 * A rejected document keeps its number and its place in the chain. A rejected
 * invoice reopens its draft, to be issued again by a person; a rejected
 * correction note makes the previous invoice stand again.
 */
import { Prisma, type ZatcaDocument, type ZatcaDocumentStatus, type ZatcaUnit } from "@prisma/client";
import { db } from "../client";
import { ZATCA_TIMEOUT_MS, ZatcaClient, type ZatcaCredential, type ZatcaVerdict } from "../zatca/api";
import { openCredential } from "../zatca/keys";
import type { ZatcaDocumentModel } from "../zatca/model";
import { awaitingDrafts, redraftOrder } from "./zatca-invoices";
import {
  AUTO_FAILED,
  CREDIT_HOLD,
  NO_UNIT,
  PAID_BEFORE_UNIT,
  REFUSED_NOTE,
  autoIssueForOrder,
  autoIssueSuppliers,
  reconcileCreditNotes,
  voidedNoteHold,
} from "./zatca-issuance";
import { PLATFORM_SUPPLIER_KEY, ZatcaError, errorTag, issuerKey, lateSupplyKey } from "./zatca-profile";
import { requireCurrentAdminActor, requireCurrentSellerActor } from "./checkout-invariants";

/** `deadline` is when the caller has to be finished, in epoch milliseconds. */
type Deps = {
  fetcher?: typeof fetch;
  timeoutMs?: number;
  deadline?: number;
  /** Portal sends name their actor; scheduled sends leave it null. */
  actor?: {
    actorId: string;
    /** Seller-portal callers name their supplier. An admin queue retry may send any supplier. */
    supplierKey?: string;
    platformAdmin?: boolean;
  };
};
type Tx = Prisma.TransactionClient;
/** `held`: the answer was set aside for a person, so it says nothing about the documents after this one. */
type Attempt = { status: ZatcaDocumentStatus; tried: boolean; held?: boolean };
type Sent = { accepted: "REPORTED" | "CLEARED"; verdict: ZatcaVerdict };

const TX_OPTIONS = { timeout: 20_000, maxWait: 20_000 } as const;
/** Longer than the two calls a send can take. */
const LEASE_MS = 2 * 60_000;
const BACKOFF_MINUTES = [1, 5, 15, 60];
/** Per call, for a send made while a payment or refund request is still waiting. */
const SEND_NOW_TIMEOUT_MS = 10_000;
/** No send is started with less than this left: it would only be cut off and made to wait longer. */
const MIN_SEND_MS = 3_000;
/** A document that could not even be sent is left alone this long, longer than a scheduled run. */
const FAULT_DELAY_MS = 60_000;
/** What the first sends of a run leave of its time, for the sweeps. */
const SWEEP_RESERVE_MS = 15_000;
/** The next attempt of a document that only a person sends again. */
export const HELD_FOR_A_PERSON = new Date("9999-12-31T00:00:00.000Z");
export const MISMATCHED_COPY =
  "The authority returned a cleared copy that is not this invoice; a person has to check it and send it again";
/** A simplified invoice is due at the authority within a day of its issue. */
const REPORTING_WINDOW_MS = 24 * 3_600_000;
const OPEN: ZatcaDocumentStatus[] = ["PENDING", "SUBMITTING"];
const SETTLED: ZatcaDocumentStatus[] = ["REPORTED", "CLEARED", "REJECTED"];
const isAccepted = (status: ZatcaDocumentStatus) => status === "REPORTED" || status === "CLEARED";

/** Not sent yet and free to be claimed: waiting, or abandoned by a sender that stopped. */
const claimable = (now: Date): Prisma.ZatcaDocumentWhereInput => ({
  OR: [{ status: "PENDING" }, { status: "SUBMITTING", OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] }],
});

const timeLeft = (deadline: number | undefined) => (deadline === undefined ? Infinity : deadline - Date.now());

/** What one call may take: its own limit, cut to what is left before the deadline. */
const callTimeout = ({ timeoutMs, deadline }: Deps) =>
  deadline === undefined ? timeoutMs : Math.max(1, Math.min(timeoutMs ?? ZATCA_TIMEOUT_MS, timeLeft(deadline)));

/** The columns of a unit's replacement, emptied. */
export const NO_PENDING = {
  pendingStatus: null,
  pendingSealedKey: null,
  pendingCsr: null,
  pendingSerial: null,
  pendingCommonName: null,
  pendingComplianceToken: null,
  pendingComplianceSecret: null,
  pendingComplianceRequestId: null,
  pendingCertificate: null,
  pendingToken: null,
  pendingSecret: null,
  pendingCertificateExpiresAt: null,
} satisfies Prisma.ZatcaUnitUncheckedUpdateInput;

/** Documents of a unit that are signed and not yet settled. */
export const unsentOf = (unitId: string, client: Pick<Tx, "zatcaDocument"> = db) =>
  client.zatcaDocument.count({ where: { unitId, status: { in: OPEN } } });

/** A note of a refused invoice would credit a sale the authority never took: it is never sent. */
async function voidNote(
  tx: Tx,
  note: { id: string; number: string; taxInvoiceId: string },
  stillUnsent: Prisma.ZatcaDocumentWhereInput,
) {
  const { count } = await tx.zatcaDocument.updateMany({
    where: { id: note.id, ...stillUnsent },
    data: { status: "REJECTED", leaseUntil: null, nextAttemptAt: null, response: { voided: true } },
  });
  if (!count) return;
  const { sellerId } = await tx.taxInvoice.findUniqueOrThrow({
    where: { id: note.taxInvoiceId },
    select: { sellerId: true },
  });
  await tx.auditLog.create({
    data: {
      actorId: null,
      sellerId,
      entityType: "TaxInvoice",
      entityId: note.taxInvoiceId,
      action: "UPDATE",
      after: { documentId: note.id, number: note.number, status: "REJECTED", voided: true },
    },
  });
}

async function requireSubmitter(tx: Tx, actor: NonNullable<Deps["actor"]>, document: { taxInvoiceId: string; supplierKey: string }) {
  const invoice = await tx.taxInvoice.findUnique({
    where: { id: document.taxInvoiceId },
    select: { supplierKey: true, sellerId: true },
  });
  if (!invoice) throw new ZatcaError("NOT_FOUND", "Document not found");
  const supplierKey = issuerKey(invoice.supplierKey ?? invoice.sellerId ?? PLATFORM_SUPPLIER_KEY);
  if (document.supplierKey !== supplierKey || (actor.supplierKey && issuerKey(actor.supplierKey) !== supplierKey)) {
    throw new ZatcaError("NOT_FOUND", "Document not found");
  }
  if (actor.platformAdmin) {
    await requireCurrentAdminActor(tx, actor.actorId);
    return;
  }
  if (supplierKey === PLATFORM_SUPPLIER_KEY) await requireCurrentAdminActor(tx, actor.actorId);
  else await requireCurrentSellerActor(tx, actor.actorId, supplierKey, "settings.manage");
}

/** Sends one document now, whatever its retry time, and says where it ended. */
export async function submitDocument(documentId: string, deps: Deps = {}): Promise<ZatcaDocumentStatus> {
  return (await attempt(documentId, deps)).status;
}

/**
 * Sends what a payment or refund has just issued, so that it does not wait for the
 * scheduled run. It never throws and never waits long; what does not go stays queued.
 */
export async function sendIssued(documentIds: string[]): Promise<void> {
  const sent = await Promise.allSettled(
    documentIds.map((id) => attempt(id, { timeoutMs: SEND_NOW_TIMEOUT_MS })),
  );
  sent.forEach((result, index) => {
    if (result.status === "rejected") {
      console.error(`[zatca] document ${documentIds[index]} was not sent: ${errorTag(result.reason)}`);
    }
  });
}

/** Sends what a unit still has queued, in the order it was signed, until the authority stops taking it. */
export async function sendUnsent(unitId: string, deps: Deps = {}): Promise<void> {
  const documents = await db.zatcaDocument.findMany({
    where: { unitId, status: { in: OPEN } },
    orderBy: { icv: "asc" },
    select: { id: true },
  });
  for (const { id } of documents) {
    try {
      const { status, tried, held } = await attempt(id, deps);
      if (tried && status === "PENDING" && !held) break;
    } catch (error) {
      console.error(`[zatca] document ${id} was not sent: ${errorTag(error)}`);
    }
  }
}

/**
 * Puts a unit's replacement in force, once it has its certificate and nothing
 * signed with the current one is unsent. Says whether it did.
 */
export async function promoteRenewal(unitId: string, actorId: string | null): Promise<boolean> {
  return db.$transaction(async (tx) => {
    // Holds off issuing, so that nothing is signed with the current key after this has looked.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "ZatcaUnit" WHERE id = ${unitId} FOR UPDATE`);
    const unit = await tx.zatcaUnit.findUniqueOrThrow({ where: { id: unitId } });
    if (unit.status !== "ACTIVE" || !unit.pendingCertificate) return false;
    if (await unsentOf(unitId, tx)) return false;
    await tx.zatcaUnit.update({
      where: { id: unitId },
      data: {
        ...NO_PENDING,
        serial: unit.pendingSerial!,
        commonName: unit.pendingCommonName!,
        sealedKey: unit.pendingSealedKey!,
        csr: unit.pendingCsr!,
        complianceToken: unit.pendingComplianceToken,
        complianceSecret: unit.pendingComplianceSecret,
        complianceRequestId: unit.pendingComplianceRequestId,
        certificate: unit.pendingCertificate,
        token: unit.pendingToken,
        secret: unit.pendingSecret,
        certificateExpiresAt: unit.pendingCertificateExpiresAt,
        lastError: null,
      },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        sellerId: unit.sellerId,
        entityType: "ZatcaUnit",
        entityId: unit.id,
        action: "ACTIVATE",
        after: { environment: unit.environment, from: "ACTIVE", status: "ACTIVE", renewed: true },
      },
    });
    return true;
  }, TX_OPTIONS);
}

/**
 * The scheduled run: drafts what payments could not, issues what automatic issuing
 * missed, makes the credit notes still owed, and sends what is due: what was never
 * tried first, then the most overdue. `supplierKeys` narrows it.
 *
 * With a `deadline`, what is already signed is sent before the sweeps, in all but
 * the last part of the time, which is theirs. Nothing new is started once the time
 * is up and no call outlasts it, so that the run ends by itself with nothing left
 * claimed.
 */
export async function submitDueDocuments(
  limit: number,
  deps: Deps & { supplierKeys?: string[] } = {},
): Promise<{ submitted: number; failed: number }> {
  const scope = deps.supplierKeys && [...new Set(deps.supplierKeys.map(issuerKey))];
  const result = { submitted: 0, failed: 0 };
  if (scope && !scope.length) return result;

  const seen: string[] = [];
  const sendDue = async (within: Deps) => {
    // Twice, so that a note goes out in the same run as the invoice it waited for.
    for (let pass = 0; pass < 2; pass++) {
      const room = limit - result.submitted - result.failed;
      if (room <= 0 || timeLeft(within.deadline) < MIN_SEND_MS) return;
      const now = new Date();
      const due = await db.zatcaDocument.findMany({
        where: {
          id: { notIn: seen },
          unit: { status: "ACTIVE" },
          ...(scope ? { supplierKey: { in: scope } } : {}),
          AND: [
            claimable(now),
            { OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
            { OR: [{ originalDocumentId: null }, { originalDocument: { status: { in: SETTLED } } }] },
          ],
        },
        // Ones that only ever retry are rescheduled each time, so they cannot keep others out.
        orderBy: [{ nextAttemptAt: { sort: "asc", nulls: "first" } }, { issuedAt: "asc" }, { icv: "asc" }],
        take: room,
        select: { id: true },
      });
      for (const { id } of due) {
        if (timeLeft(within.deadline) < MIN_SEND_MS) return;
        seen.push(id);
        try {
          const { status, tried } = await attempt(id, within);
          if (tried) result[isAccepted(status) ? "submitted" : "failed"] += 1;
          else await endTurn(id);
        } catch (error) {
          console.error(`[zatca] document ${id} was not sent: ${errorTag(error)}`);
          result.failed += 1;
          await endTurn(id, FAULT_DELAY_MS);
        }
      }
    }
  };

  if (deps.deadline !== undefined) await sendDue({ ...deps, deadline: deps.deadline - SWEEP_RESERVE_MS });
  await sweep("orders without drafts", () => draftMissed(limit, scope, deps.deadline));
  await sweep("missed invoices", () => issueMissed(limit, scope, deps.deadline));
  await sweep("missed credit notes", () => noteMissed(limit, scope, deps.deadline));
  await sendDue(deps);
  await sweep("waiting certificates", () => promoteWaiting(scope, deps.deadline));
  return result;
}

/** A document the run could not send goes behind those still waiting for their turn. */
const endTurn = (id: string, delayMs = 0) =>
  db.zatcaDocument.updateMany({
    where: { id, status: { in: OPEN } },
    data: { nextAttemptAt: new Date(Date.now() + delayMs) },
  });

/** Replacements that were only waiting for the queue to empty. */
async function promoteWaiting(scope?: string[], deadline?: number) {
  const waiting = await db.zatcaUnit.findMany({
    where: { status: "ACTIVE", pendingCertificate: { not: null }, ...(scope ? { supplierKey: { in: scope } } : {}) },
    select: { id: true },
  });
  for (const { id } of waiting) {
    if (timeLeft(deadline) <= 0) return;
    await promoteRenewal(id, null);
  }
}

async function sweep(what: string, run: () => Promise<void>) {
  try {
    await run();
  } catch (error) {
    console.error(`[zatca] the sweep for ${what} failed: ${errorTag(error)}`);
  }
}

/**
 * Drafts the orders marked as paid without any. Only the mark makes an order one of
 * them, so none from before e-invoicing is drafted after the fact. Longest untried
 * first, so that one that always fails does not keep the others out.
 */
async function draftMissed(limit: number, scope?: string[], deadline?: number) {
  if (limit <= 0) return;
  const owed = await db.zatcaOwedDraft.findMany({
    where: { order: awaitingDrafts(scope) },
    orderBy: [{ lastTriedAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
    take: limit,
    select: { orderId: true },
  });
  for (const { orderId } of owed) {
    if (timeLeft(deadline) <= 0) return;
    try {
      await db.zatcaOwedDraft.updateMany({ where: { orderId }, data: { lastTriedAt: new Date() } });
      if ((await redraftOrder(orderId)).length) await db.zatcaOwedDraft.deleteMany({ where: { orderId } });
    } catch (error) {
      console.error(`[zatca] order ${orderId} was not drafted: ${errorTag(error)}`);
    }
  }
}

/**
 * Paid simplified drafts that automatic issuing never finished. Only suppliers who can be
 * issued for share the limit. Half of it goes to drafts with no reason of their own to be
 * held, newest first, so that one just missed does not queue behind those that stay held;
 * the rest goes by turns, longest untouched first, so that every draft is reached.
 */
async function issueMissed(limit: number, scope?: string[], deadline?: number) {
  if (limit <= 0) return;
  const keys = await autoIssueSuppliers(scope);
  if (!keys.length) return;
  const suppliers: Prisma.TaxInvoiceWhereInput[] = [
    { supplierKey: { in: keys } },
    { supplierKey: null, sellerId: { in: keys } },
  ];
  if (keys.includes(PLATFORM_SUPPLIER_KEY)) {
    suppliers.push({ supplierKey: { startsWith: `${PLATFORM_SUPPLIER_KEY}:` } }, { supplierKey: null, sellerId: null });
  }
  const pick = (
    narrowed: Prisma.TaxInvoiceWhereInput,
    orderBy: Prisma.TaxInvoiceOrderByWithRelationInput,
    take: number,
  ) =>
    db.taxInvoice.findMany({
      where: {
        issuedAt: null,
        invoiceType: "SIMPLIFIED",
        zatcaDocuments: { none: {} },
        AND: [{ OR: suppliers }, { OR: [{ holdReason: null }, { holdReason: { not: PAID_BEFORE_UNIT } }] }, narrowed],
        order: { status: { notIn: ["CANCELLED", "REFUNDED"] }, payments: { some: { paidAt: { not: null } } } },
      },
      orderBy,
      distinct: ["orderId"],
      take,
      select: { orderId: true },
    });
  const fresh = await pick(
    { OR: [{ holdReason: null }, { holdReason: NO_UNIT }, { holdReason: AUTO_FAILED }] },
    { createdAt: "desc" },
    Math.ceil(limit / 2),
  );
  const inTurn = await pick(
    { orderId: { notIn: fresh.map((draft) => draft.orderId) } },
    { updatedAt: "asc" },
    Math.max(limit - fresh.length, 1),
  );
  for (const { orderId } of [...fresh, ...inTurn]) {
    if (timeLeft(deadline) <= 0) return;
    // Not every attempt writes to the draft, so its turn is recorded here.
    await db.taxInvoice.updateMany({ where: { orderId, issuedAt: null }, data: { updatedAt: new Date() } });
    await autoIssueForOrder(orderId);
  }
}

/**
 * Orders where an invoice with something left to credit lacks a note its
 * cancellation or a refund calls for, including one that waited for the seller's
 * consent. A refund is judged by the invoice it falls to, as invoiceForRefund
 * picks it; one that falls to none is picked too, so that it is held.
 */
export async function ordersOwedNotes(limit: number, scope?: string[]): Promise<string[]> {
  const scoped = scope ? Prisma.sql`AND s."supplierKey" IN (${Prisma.join(scope)})` : Prisma.empty;
  /** Some line of this invoice was returned. */
  const hasReturned = (invoice: Prisma.Sql) => Prisma.sql`EXISTS (
    SELECT 1 FROM "ReturnRequestItem" ri
    WHERE ri."returnRequestId" = rr.id
      AND ${invoice}."sellerSnapshot"->'lines' @> jsonb_build_array(jsonb_build_object('orderItemId', ri."orderItemId"))
  )`;
  const ofReturningSeller = (invoice: Prisma.Sql) => Prisma.sql`(
    ${invoice}."sellerId" = rr."sellerId" OR ${invoice}."supplierKey" = ${lateSupplyKey("")} || rr."sellerId"
  )`;
  const [t, other] = [Prisma.sql`t`, Prisma.sql`x`];
  const inOrder = (matches: Prisma.Sql) =>
    Prisma.sql`EXISTS (SELECT 1 FROM "TaxInvoice" x WHERE x."orderId" = o.id AND ${matches})`;
  const orders = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM (
      SELECT DISTINCT o.id
      FROM "Order" o
      JOIN "TaxInvoice" t ON t."orderId" = o.id AND t."issuedAt" IS NOT NULL
      JOIN "ZatcaDocument" s ON s."taxInvoiceId" = t.id AND s.number = t."invoiceNo"
      WHERE s."totalAmount" > COALESCE((
        SELECT SUM(n."totalAmount") FROM "ZatcaDocument" n
        WHERE n."originalDocumentId" = s.id AND n.status::text <> 'REJECTED'
      ), 0)
      AND (
        t."holdReason" LIKE ${`${CREDIT_HOLD}%`}
        OR (o.status::text IN ('CANCELLED', 'REFUNDED') AND NOT EXISTS (
          SELECT 1 FROM "ZatcaDocument" n
          WHERE n."originalDocumentId" = s.id AND n."documentKey" LIKE 'CREDIT:order-' || o.id || ':%'
        ))
        OR (o.status::text NOT IN ('CANCELLED', 'REFUNDED') AND EXISTS (
          SELECT 1 FROM "Refund" r
          LEFT JOIN "ReturnRequest" rr ON rr.id = r."returnRequestId"
          WHERE r."orderId" = o.id AND r.status::text = 'COMPLETED'
          AND NOT EXISTS (
            SELECT 1 FROM "TaxInvoice" ti
            JOIN "ZatcaDocument" os ON os."taxInvoiceId" = ti.id AND os.number = ti."invoiceNo"
            JOIN "ZatcaDocument" n ON n."originalDocumentId" = os.id
            WHERE ti."orderId" = o.id AND n."documentKey" LIKE 'CREDIT:' || r.id || ':%'
          )
          AND (
            rr.id IS NULL
            OR ${hasReturned(t)}
            OR (NOT ${inOrder(hasReturned(other))} AND (${ofReturningSeller(t)} OR NOT ${inOrder(ofReturningSeller(other))}))
          )
        ))
      ) ${scoped}
    ) owed
    ORDER BY random()
    LIMIT ${limit}
  `);
  return orders.map(({ id }) => id);
}

async function noteMissed(limit: number, scope?: string[], deadline?: number) {
  for (const id of await ordersOwedNotes(limit, scope)) {
    if (timeLeft(deadline) <= 0) return;
    await reconcileCreditNotes(id);
  }
}

async function attempt(documentId: string, deps: Deps): Promise<Attempt> {
  let found = await db.zatcaDocument.findUnique({
    where: { id: documentId },
    include: { unit: true, originalDocument: { select: { status: true } } },
  });
  if (!found) throw new ZatcaError("NOT_FOUND", "Document not found");
  let claimedLeaseUntil: Date | null = null;
  if (deps.actor) {
    const claimed = await db.$transaction(async (tx) => {
      await requireSubmitter(tx, deps.actor!, found!);
      const now = new Date();
      claimedLeaseUntil = new Date(now.getTime() + LEASE_MS);
      const { count } = await tx.zatcaDocument.updateMany({
        where: { id: found!.id, ...claimable(now) },
        data: {
          status: "SUBMITTING",
          leaseUntil: claimedLeaseUntil,
          attempts: { increment: 1 },
        },
      });
      if (count !== 1) return false;
      await tx.$executeRaw(Prisma.sql`SELECT id FROM "TaxInvoice" WHERE id = ${found!.taxInvoiceId} FOR UPDATE`);
      await requireSubmitter(tx, deps.actor!, found!);
      return true;
    }, TX_OPTIONS);
    if (!claimed) return { status: await statusOf(found.id), tried: false };
    found = await db.zatcaDocument.findUniqueOrThrow({
      where: { id: found.id },
      include: { unit: true, originalDocument: { select: { status: true } } },
    });
  }
  const { unit, originalDocument, ...document } = found;
  const untouched = { status: document.status, tried: false };
  if (SETTLED.includes(document.status)) return untouched;

  // Actor-scoped callers must not leave a claimed document stranded when one
  // of the pre-send checks says it cannot go now. An actorless scheduled send
  // retains the existing short-lease behavior.
  const releaseActorClaim = async () => {
    if (!deps.actor) return;
    await db.zatcaDocument.updateMany({
      where: {
        id: document.id,
        status: "SUBMITTING",
        attempts: document.attempts,
        leaseUntil: claimedLeaseUntil,
      },
      data: { status: "PENDING", leaseUntil: null },
    });
  };

  if (originalDocument?.status === "REJECTED") {
    if (deps.actor) await releaseActorClaim();
    await db.$transaction((tx) => voidNote(tx, document, claimable(new Date())), TX_OPTIONS);
    return { status: await statusOf(document.id), tried: false };
  }
  // A note follows its invoice.
  if (originalDocument && !isAccepted(originalDocument.status)) {
    await releaseActorClaim();
    return untouched;
  }

  if (unit.status !== "ACTIVE") {
    await releaseActorClaim();
    return untouched;
  }
  const sandbox = unit.environment === "SANDBOX";
  const token = sandbox ? unit.complianceToken : unit.token;
  const secret = sandbox ? unit.complianceSecret : unit.secret;
  if (!token || !secret) {
    await releaseActorClaim();
    return untouched;
  }
  const sealedTo = { supplierKey: unit.supplierKey, environment: unit.environment };
  const credential: ZatcaCredential = {
    token: openCredential(token, sealedTo, "token"),
    secret: openCredential(secret, sealedTo, "secret"),
  };

  const now = new Date();
  if (!deps.actor) {
    const { count } = await db.zatcaDocument.updateMany({
      where: { id: document.id, ...claimable(now) },
      data: { status: "SUBMITTING", leaseUntil: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 } },
    });
    if (!count) return { status: await statusOf(document.id), tried: false };
  }
  const { attempts } = await db.zatcaDocument.findUniqueOrThrow({
    where: { id: document.id },
    select: { attempts: true },
  });

  if (deps.actor) {
    try {
      await db.$transaction((tx) => requireSubmitter(tx, deps.actor!, document));
    } catch (error) {
      await releaseActorClaim();
      throw error;
    }
  }
  const sent = await send(unit, document, credential, deps);
  await record({ ...document, attempts }, unit, sent);
  return { status: await statusOf(document.id), tried: true, held: sent.verdict.outcome === "mismatch" };
}

const statusOf = async (id: string) =>
  (await db.zatcaDocument.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;

async function send(unit: ZatcaUnit, document: ZatcaDocument, credential: ZatcaCredential, deps: Deps): Promise<Sent> {
  // Asked again for each call, as a second call has less time than the first.
  const client = () => new ZatcaClient(unit.environment, deps.fetcher, callTimeout(deps));
  const standard = document.profile === "STANDARD";
  const accepted = standard ? "CLEARED" : "REPORTED";
  const body = { invoiceHash: document.hash, uuid: document.uuid, xml: document.signedXml };
  // The developer portal's unit has only a compliance CSID.
  if (unit.environment === "SANDBOX") return { accepted, verdict: await client().checkCompliance(credential, body) };
  if (standard) {
    const verdict = await client().clearance(credential, body);
    // 303: clearance is switched off, so the invoice is reported instead.
    if (verdict.outcome !== "use_reporting") return { accepted, verdict };
  }
  return { accepted: "REPORTED", verdict: await client().reporting(credential, body) };
}

/** Saves what the authority answered, and what follows from it. */
async function record(document: ZatcaDocument, unit: ZatcaUnit, { accepted, verdict }: Sent) {
  await db.$transaction(async (tx) => {
    // The invoice row first, as issuing does.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "TaxInvoice" WHERE id = ${document.taxInvoiceId} FOR UPDATE`);
    const invoice = await tx.taxInvoice.findUniqueOrThrow({ where: { id: document.taxInvoiceId } });
    const now = new Date();
    const late = document.profile === "SIMPLIFIED" && now.getTime() > document.issuedAt.getTime() + REPORTING_WINDOW_MS;
    const messages = { warnings: verdict.warnings, errors: verdict.errors };
    const response = {
      outcome: verdict.outcome,
      httpStatus: verdict.httpStatus,
      ...messages,
      ...(late ? { late: true } : {}),
    } as unknown as Prisma.InputJsonValue;
    const settled = { httpStatus: verdict.httpStatus, response, leaseUntil: null };
    // An answer about the document itself counts even if the lease has since passed to another sender.
    const open = { id: document.id, status: { in: OPEN } };
    // Anything else is only this sender's to say.
    const mine = { id: document.id, status: "SUBMITTING" as const, attempts: document.attempts };

    let status: ZatcaDocumentStatus = "PENDING";
    if (verdict.outcome === "accepted") {
      status = accepted;
      const { count } = await tx.zatcaDocument.updateMany({
        where: open,
        data: { ...settled, status, nextAttemptAt: null, clearedXml: verdict.clearedXml },
      });
      if (!count) return;
      await tx.taxInvoice.updateMany({ where: { id: invoice.id, holdReason: MISMATCHED_COPY }, data: { holdReason: null } });
      if (document.documentKey.startsWith("INVOICE:") && invoice.invoiceNo === document.number) {
        await tx.taxInvoice.update({
          where: { id: invoice.id },
          data: {
            submissionStatus: status === "CLEARED" ? "CLEARED" : "REPORTED",
            submittedAt: now,
            acceptedAt: now,
            zatcaStatusCode: verdict.httpStatus,
            zatcaResponse: messages as unknown as Prisma.InputJsonValue,
          },
        });
      }
    } else if (verdict.outcome === "mismatch") {
      // Cleared, the authority says, but with a copy of something else: nothing of it is kept.
      const { count } = await tx.zatcaDocument.updateMany({
        where: mine,
        data: { ...settled, status, nextAttemptAt: HELD_FOR_A_PERSON },
      });
      if (!count) return;
      await tx.taxInvoice.updateMany({ where: { id: invoice.id, holdReason: null }, data: { holdReason: MISMATCHED_COPY } });
    } else if (verdict.outcome === "rejected") {
      status = "REJECTED";
      const { count } = await tx.zatcaDocument.updateMany({
        where: open,
        data: { ...settled, status, nextAttemptAt: null },
      });
      if (!count) return;
      await rejected(tx, document, invoice, verdict, now);
    } else if (verdict.outcome === "auth") {
      const { count } = await tx.zatcaDocument.updateMany({
        where: mine,
        data: { ...settled, status, nextAttemptAt: null },
      });
      if (!count) return;
      await suspend(tx, unit, verdict);
    } else {
      const minutes = BACKOFF_MINUTES[Math.min(document.attempts, BACKOFF_MINUTES.length) - 1]!;
      const delay = Math.max(minutes * 60_000 * (1 + Math.random() / 10), (verdict.retryAfterSeconds ?? 0) * 1000);
      const { count } = await tx.zatcaDocument.updateMany({
        where: mine,
        data: { ...settled, status, nextAttemptAt: new Date(now.getTime() + delay) },
      });
      if (!count) return;
    }
    await tx.auditLog.create({
      data: {
        actorId: null,
        sellerId: invoice.sellerId,
        entityType: "TaxInvoice",
        entityId: invoice.id,
        action: "UPDATE",
        after: {
          documentId: document.id,
          number: document.number,
          status,
          httpStatus: verdict.httpStatus,
          codes: verdict.errors.map((error) => error.code),
        },
      },
    });
  }, TX_OPTIONS);
}

/** The authority refused the unit's credentials: nothing more is sent until a person resumes it. */
async function suspend(tx: Tx, unit: ZatcaUnit, verdict: ZatcaVerdict) {
  const lastError = `The tax authority refused this unit's credentials (HTTP ${verdict.httpStatus})`;
  const { count } = await tx.zatcaUnit.updateMany({
    // Not a unit that has been given new credentials since this send began.
    where: { id: unit.id, status: "ACTIVE", token: unit.token, complianceToken: unit.complianceToken },
    data: { status: "SUSPENDED", lastError },
  });
  if (!count) return;
  await tx.auditLog.create({
    data: {
      actorId: null,
      sellerId: unit.sellerId,
      entityType: "ZatcaUnit",
      entityId: unit.id,
      action: "SUSPEND",
      after: { environment: unit.environment, from: "ACTIVE", status: "SUSPENDED", lastError },
    },
  });
  console.error(`[zatca] ALERT unit ${unit.id} suspended: ${lastError}`);
}

/** What a refusal means for the draft, the notes and the invoice it corrected. */
async function rejected(
  tx: Tx,
  document: ZatcaDocument,
  invoice: { id: string; invoiceNo: string | null; issuedAt: Date | null },
  verdict: ZatcaVerdict,
  now: Date,
) {
  const why = verdict.errors.map((error) => `${error.code} ${error.message}`.trim()).join("; ") || "no reason given";
  const short = (text: string) => text.slice(0, 1000);
  const notes = await tx.zatcaDocument.findMany({
    where: { originalDocumentId: document.id, status: "PENDING" },
    select: { id: true, number: true, taxInvoiceId: true },
  });
  for (const note of notes) await voidNote(tx, note, { status: "PENDING" });
  const hold = async (holdReason: string, data: Prisma.TaxInvoiceUpdateInput = {}) => {
    await tx.taxInvoice.update({ where: { id: invoice.id }, data: { ...data, holdReason: short(holdReason) } });
  };

  if (document.documentKey.startsWith("INVOICE:")) {
    const lost = voidedNoteHold(await tx.zatcaDocument.findMany({ where: { taxInvoiceId: invoice.id } }));
    // The authority's words are cut first, so that a voided note is still named.
    const reason = [`Rejected by the tax authority: ${why}`.slice(0, 600), lost].filter(Boolean).join("; ");
    // A corrected draft no longer shows the refused invoice.
    if (invoice.invoiceNo !== document.number) return hold(reason);
    return hold(reason, {
      invoiceNo: null,
      issuedAt: null,
      signedXml: null,
      qrCode: null,
      invoiceHash: null,
      previousInvoiceHash: null,
      icv: null,
      submissionStatus: "DRAFT",
      zatcaStatusCode: verdict.httpStatus,
      zatcaResponse: { errors: verdict.errors } as unknown as Prisma.InputJsonValue,
      submittedAt: now,
      acceptedAt: null,
    });
  }

  const reason = `${CREDIT_HOLD}: ${REFUSED_NOTE} ${document.number}: ${why}`;
  const correction = document.documentKey.startsWith("CREDIT:correction-") && invoice.issuedAt === null;
  if (!correction || !document.originalDocumentId) return hold(reason);

  // The correction did not happen, so the invoice it set out to replace stands.
  const original = await tx.zatcaDocument.findUniqueOrThrow({ where: { id: document.originalDocumentId } });
  const model = original.model as unknown as ZatcaDocumentModel;
  await hold(reason, {
    invoiceNo: original.number,
    invoiceUuid: original.uuid,
    invoiceType: original.profile,
    signedXml: original.signedXml,
    qrCode: original.qrCode,
    invoiceHash: original.hash,
    previousInvoiceHash: original.previousHash,
    icv: original.icv,
    issuedAt: original.issuedAt,
    totalAmount: original.totalAmount,
    vatAmount: original.vatAmount,
    netAmount: original.netAmount,
    submissionStatus: original.status === "CLEARED" ? "CLEARED" : "REPORTED",
    zatcaStatusCode: original.httpStatus,
    submittedAt: original.updatedAt,
    acceptedAt: original.updatedAt,
    buyerDetails: model.buyer ? (model.buyer as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    supplyDate: model.supplyDate ? new Date(`${model.supplyDate}T12:00:00+03:00`) : null,
    notes: model.note ?? null,
    purchaseOrderRef: model.orderReference ?? null,
  });
}
