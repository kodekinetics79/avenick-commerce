import {
  AuditAction,
  type Country,
  type DocumentStatus,
  type DocumentType,
} from "@prisma/client";
import { db } from "../index";
import { lockProductCommercialRows, requireCurrentSellerActor } from "./checkout-invariants";

/** Evidence that describes a product; organization KYC types live in SellerDocument. */
export const PRODUCT_DOCUMENT_TYPES = [
  "DATASHEET",
  "SASO_CERTIFICATE",
  "SFDA_APPROVAL",
  "HALAL_CERTIFICATE",
  "ESMA_CERTIFICATE",
  "ISO_CERTIFICATE",
  "OTHER",
] as const satisfies readonly DocumentType[];

export function productDocumentKeyPrefix(sellerId: string): string {
  return `private/sellers/${sellerId}/product-documents/`;
}

export function isProductDocumentKey(fileUrl: string, sellerId: string): boolean {
  if (!fileUrl.startsWith(productDocumentKeyPrefix(sellerId))) return false;
  const rest = fileUrl.slice(productDocumentKeyPrefix(sellerId).length);
  return /^[a-z0-9]+-[0-9a-f]{12}\.(?:jpe?g|png|webp|pdf)$/.test(rest);
}

export interface RecordProductComplianceDocumentInput {
  productId: string;
  sellerId: string;
  actorId: string;
  type: DocumentType;
  fileKey: string;
  fileName: string;
  fileSize?: number | null;
  mimeType?: string | null;
  issuingBody?: string | null;
  certificateNo?: string | null;
  validFrom?: Date | null;
  validUntil?: Date | null;
  countries?: readonly Country[];
}

export interface RecordProductComplianceDocumentResult {
  id: string;
  status: DocumentStatus;
}

export async function recordProductComplianceDocument(
  input: RecordProductComplianceDocumentInput,
): Promise<RecordProductComplianceDocumentResult> {
  const fileName = input.fileName.trim();
  if (!fileName || fileName.length > 255) throw new Error("A valid file name is required");
  if (!(PRODUCT_DOCUMENT_TYPES as readonly DocumentType[]).includes(input.type)) throw new Error("Unknown document type");
  if (!isProductDocumentKey(input.fileKey, input.sellerId)) {
    throw new Error("Only files uploaded through the product editor can be recorded");
  }
  if (
    input.fileSize !== undefined &&
    input.fileSize !== null &&
    (!Number.isSafeInteger(input.fileSize) || input.fileSize <= 0)
  ) {
    throw new Error("File size must be a positive number of bytes");
  }
  if (input.validFrom && Number.isNaN(input.validFrom.getTime())) throw new Error("Valid-from date is invalid");
  if (input.validUntil && Number.isNaN(input.validUntil.getTime())) throw new Error("Valid-until date is invalid");
  if (input.validFrom && input.validUntil && input.validUntil < input.validFrom) {
    throw new Error("Valid-until date must not be before valid-from date");
  }

  const countries = [...new Set(input.countries ?? [])];
  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, "catalog.manage");
    await lockProductCommercialRows(tx, [input.productId]);
    const product = await tx.product.findFirst({
      where: { id: input.productId, sellerId: input.sellerId, deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new Error("Product not found");

    const document = await tx.productComplianceDocument.create({
      data: {
        productId: input.productId,
        sellerId: input.sellerId,
        type: input.type,
        fileUrl: input.fileKey,
        fileName,
        issuingBody: input.issuingBody?.trim() || null,
        certificateNo: input.certificateNo?.trim() || null,
        validFrom: input.validFrom ?? null,
        validUntil: input.validUntil ?? null,
        countries,
        status: "PENDING_REVIEW",
      },
      select: { id: true, status: true },
    });

    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: input.sellerId,
        entityType: "ProductComplianceDocument",
        entityId: document.id,
        action: AuditAction.CREATE,
        after: {
          source: "SELLER_PRODUCT_EDITOR",
          productId: input.productId,
          type: input.type,
          fileName,
          fileSize: input.fileSize ?? null,
          mimeType: input.mimeType ?? null,
          status: "PENDING_REVIEW",
          validFrom: input.validFrom?.toISOString() ?? null,
          validUntil: input.validUntil?.toISOString() ?? null,
          countries,
        },
      },
    });

    return document;
  });
}
