import { AuditAction, type CompanyStatus, type DocumentStatus, type DocumentType, type Prisma } from "@prisma/client";
import { db } from "../index";
import { DocumentNotPendingError } from "./admin";
import { lockCompanyApprovalRows, lockUserCommerceRows, requireCurrentAdminActor } from "./checkout-invariants";
import { documentTypeExpires, SUPERSEDED_REJECTION_REASON } from "./seller-documents";

// ─── BUYER COMPANY VERIFICATION DOCUMENTS ────────────────────────────────────
//
// The only write path for CompanyDocument. setCompanyStatus (services/admin.ts)
// activates a company only on approved, reviewed, unexpired rows of the types
// below, so without these two writes no business account can trade.
//
// As with seller documents, the browser PUTs the file straight to private object
// storage and only the resulting object KEY is recorded here.

/** The evidence the activation gate reads. */
export const COMPANY_DOCUMENT_TYPES: readonly DocumentType[] = ["COMMERCIAL_REGISTRATION", "VAT_CERTIFICATE"];

/** A VAT certificate is required only of a company that gave a VAT number. */
export function requiredCompanyDocumentTypes(vatNumber: string | null): readonly DocumentType[] {
  return vatNumber?.trim() ? COMPANY_DOCUMENT_TYPES : ["COMMERCIAL_REGISTRATION"];
}

/** Required types with nothing waiting for review and nothing approved and in date. */
export function missingCompanyDocumentTypes(
  vatNumber: string | null,
  documents: ReadonlyArray<{ type: DocumentType; status: DocumentStatus; expiresOn: Date | null }>,
  now = new Date(),
): DocumentType[] {
  return requiredCompanyDocumentTypes(vatNumber).filter(
    (type) =>
      !documents.some(
        (row) =>
          row.type === type &&
          (row.status === "PENDING_REVIEW" || (row.status === "APPROVED" && (!row.expiresOn || row.expiresOn > now))),
      ),
  );
}

/**
 * Company statuses whose administrator may file and read evidence. An unverified
 * company has to be able to upload or the gate never opens; an active one renews.
 */
export const DOCUMENT_UPLOAD_COMPANY_STATUSES: readonly CompanyStatus[] = [
  "PENDING_VERIFICATION",
  "INFO_REQUESTED",
  "ACTIVE",
  "SUSPENDED",
];

/** Mirrors the namespace the presigner issues for a company principal. */
export function companyDocumentKeyPrefix(companyId: string): string {
  return `private/companies/${companyId}/documents/`;
}

export function isCompanyDocumentKey(fileUrl: string, companyId: string): boolean {
  const prefix = companyDocumentKeyPrefix(companyId);
  return fileUrl.startsWith(prefix) && /^[a-z0-9]+-[0-9a-f]{12}\.(?:jpe?g|png|webp|pdf)$/.test(fileUrl.slice(prefix.length));
}

const NOT_ADMINISTRATOR = "Only this company's administrator can manage its documents";

/**
 * The company whose documents `actorId` may file and read, or null. Route and
 * page code must additionally apply requireDurableSessionGate to `user`.
 */
export async function findCompanyDocumentAccount(
  actorId: string,
  client: Pick<Prisma.TransactionClient, "companyMember"> = db,
) {
  const member = await client.companyMember.findUnique({
    where: { userId: actorId },
    select: {
      companyId: true,
      role: true,
      isActive: true,
      user: { select: { role: true, status: true, deletedAt: true, sessionsValidAfter: true } },
      company: { select: { nameEn: true, status: true, vatNumber: true, submittedAt: true, deletedAt: true } },
    },
  });
  if (
    !member?.isActive ||
    member.role !== "COMPANY_ADMIN" ||
    !["CONSUMER", "COMPANY_ADMIN", "COMPANY_BUYER", "COMPANY_APPROVER"].includes(member.user.role) ||
    member.user.status !== "ACTIVE" ||
    member.user.deletedAt ||
    member.company.deletedAt ||
    !DOCUMENT_UPLOAD_COMPANY_STATUSES.includes(member.company.status)
  ) {
    return null;
  }
  return { companyId: member.companyId, company: member.company, user: member.user };
}

export async function listCompanyDocuments(companyId: string, actorId: string) {
  const account = await findCompanyDocumentAccount(actorId);
  if (account?.companyId !== companyId) throw new Error(NOT_ADMINISTRATOR);
  return db.companyDocument.findMany({
    where: { companyId },
    orderBy: { uploadedAt: "desc" },
    select: {
      id: true,
      type: true,
      fileName: true,
      status: true,
      expiresOn: true,
      rejectionReason: true,
      uploadedAt: true,
    },
  });
}

/** For the buyer view link: null unless the document is the caller's company's. */
export async function findCompanyDocumentForOwner(documentId: string, actorId: string) {
  const account = await findCompanyDocumentAccount(actorId);
  if (!account) return null;
  return db.companyDocument.findFirst({
    where: { id: documentId, companyId: account.companyId },
    select: { companyId: true, fileUrl: true },
  });
}

/** For the reviewer view link: platform admins only. */
export async function findCompanyDocumentForReview(documentId: string, actorId: string) {
  return db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, actorId);
    return tx.companyDocument.findUnique({ where: { id: documentId }, select: { companyId: true, fileUrl: true } });
  });
}

export interface RecordCompanyDocumentInput {
  companyId: string;
  actorId: string;
  type: DocumentType;
  /** Object key returned by the presigner; stored verbatim in fileUrl. */
  fileKey: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  expiryDate?: Date | null;
}

/**
 * Record an uploaded document for admin review. An approved row is never
 * overwritten; an older open review of the same type is closed as superseded so
 * the reviewer sees one item. The first upload of a registered company also
 * stamps submittedAt, which registration leaves empty and activation requires.
 */
export async function recordCompanyDocument(input: RecordCompanyDocumentInput) {
  const fileName = input.fileName.trim();
  if (!fileName) throw new Error("A file name is required");
  if (fileName.length > 255) throw new Error("File names must be 255 characters or fewer");
  if (!COMPANY_DOCUMENT_TYPES.includes(input.type)) throw new Error("Unknown document type");
  if (!isCompanyDocumentKey(input.fileKey, input.companyId)) {
    throw new Error("Only files uploaded through the company documents page can be recorded");
  }
  if (!Number.isSafeInteger(input.fileSize) || input.fileSize <= 0) {
    throw new Error("File size must be a positive number of bytes");
  }
  const expiresOn = documentTypeExpires(input.type) ? (input.expiryDate ?? null) : null;
  if (expiresOn && Number.isNaN(expiresOn.getTime())) throw new Error("Expiry date is not a valid date");

  return db.$transaction(async (tx) => {
    await lockCompanyApprovalRows(tx, [input.companyId]);
    await lockUserCommerceRows(tx, [input.actorId]);
    const account = await findCompanyDocumentAccount(input.actorId, tx);
    if (account?.companyId !== input.companyId) throw new Error(NOT_ADMINISTRATOR);
    const audit = (entityId: string, action: AuditAction, data: { before?: Prisma.InputJsonValue; after: Prisma.InputJsonValue }) =>
      tx.auditLog.create({
        data: { actorId: input.actorId, companyId: input.companyId, entityType: "CompanyDocument", entityId, action, ...data },
      });

    const openReviews = await tx.companyDocument.findMany({
      where: { companyId: input.companyId, type: input.type, status: "PENDING_REVIEW" },
      select: { id: true },
    });
    const supersededIds: string[] = [];
    for (const row of openReviews) {
      const { count } = await tx.companyDocument.updateMany({
        where: { id: row.id, status: "PENDING_REVIEW" },
        data: { status: "REJECTED", rejectionReason: SUPERSEDED_REJECTION_REASON },
      });
      if (count !== 1) continue;
      supersededIds.push(row.id);
      await audit(row.id, AuditAction.STATUS_CHANGE, {
        before: { status: "PENDING_REVIEW" },
        after: { status: "REJECTED", reason: SUPERSEDED_REJECTION_REASON },
      });
    }

    const document = await tx.companyDocument.create({
      data: {
        companyId: input.companyId,
        type: input.type,
        fileUrl: input.fileKey,
        fileName,
        fileSize: input.fileSize,
        mimeType: input.mimeType,
        status: "PENDING_REVIEW",
        expiresOn,
      },
      select: { id: true, status: true },
    });

    if (account.company.status === "PENDING_VERIFICATION" && !account.company.submittedAt) {
      await tx.company.update({ where: { id: input.companyId }, data: { submittedAt: new Date() } });
    }

    await audit(document.id, AuditAction.CREATE, {
      after: {
        source: "COMPANY_DOCUMENT_UPLOAD",
        type: input.type,
        fileName,
        fileSize: input.fileSize,
        mimeType: input.mimeType,
        expiresOn: expiresOn?.toISOString() ?? null,
        supersededIds,
      },
    });

    return { id: document.id, status: document.status, supersededIds };
  });
}

/**
 * Record a platform admin's decision. Only a PENDING_REVIEW row can be decided;
 * an approval retires the older approved row of the same type.
 */
export async function reviewCompanyDocument(documentId: string, status: DocumentStatus, actorId: string, reason?: string) {
  if (status !== "APPROVED" && status !== "REJECTED") throw new Error("A document review records APPROVED or REJECTED");
  const rejectionReason = status === "REJECTED" ? (reason?.trim() ?? "") : null;
  if (status === "REJECTED" && !rejectionReason) throw new Error("A rejection needs a reason the company can act on");

  return db.$transaction(async (tx) => {
    const current = await tx.companyDocument.findUnique({ where: { id: documentId } });
    if (current) await lockCompanyApprovalRows(tx, [current.companyId]);
    await requireCurrentAdminActor(tx, actorId);
    if (!current) throw new Error("Company document not found");
    const audit = (entityId: string, before: Prisma.InputJsonValue, after: Prisma.InputJsonValue) =>
      tx.auditLog.create({
        data: { actorId, companyId: current.companyId, entityType: "CompanyDocument", entityId, action: AuditAction.STATUS_CHANGE, before, after },
      });

    const { count } = await tx.companyDocument.updateMany({
      where: { id: documentId, status: "PENDING_REVIEW" },
      data: { status, reviewedAt: new Date(), reviewedById: actorId, rejectionReason },
    });
    if (count !== 1) {
      const now = await tx.companyDocument.findUnique({ where: { id: documentId }, select: { status: true } });
      throw new DocumentNotPendingError(documentId, now?.status ?? current.status);
    }
    await audit(documentId, { status: "PENDING_REVIEW" }, { status, reason: rejectionReason });

    if (status === "APPROVED") {
      const previous = await tx.companyDocument.findMany({
        where: { companyId: current.companyId, type: current.type, status: "APPROVED", NOT: { id: documentId } },
        select: { id: true },
      });
      for (const row of previous) {
        const retired = await tx.companyDocument.updateMany({
          where: { id: row.id, status: "APPROVED" },
          data: { status: "REJECTED", rejectionReason: SUPERSEDED_REJECTION_REASON },
        });
        if (retired.count !== 1) continue;
        await audit(row.id, { status: "APPROVED" }, { status: "REJECTED", reason: SUPERSEDED_REJECTION_REASON });
      }
    }
    return { id: documentId, companyId: current.companyId, status };
  });
}
