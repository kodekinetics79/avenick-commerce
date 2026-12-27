"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { RATE_LIMITS, checkRateLimit } from "@avenick/auth/rate-limit";
import {
  PRODUCT_DOCUMENT_TYPES,
  recordProductComplianceDocument,
  type Country,
  type DocumentType,
} from "@avenick/database";
import { log } from "@avenick/observability";
import { RECORD_ID } from "@avenick/utils";
import {
  UPLOAD_POLICIES,
  browserDirectUploadsEnabled,
  isKeyInUploadNamespace,
} from "@avenick/utils/browser-upload-policy";
import { requireSellerActionPermission } from "@/lib/auth";

const PRODUCT_DOCUMENT_POLICY = UPLOAD_POLICIES["product-document"];
const GCC_COUNTRIES = ["AE", "SA", "QA", "KW", "OM", "BH"] as const;

const ProductDocumentSchema = z.object({
  productId: z.string().regex(RECORD_ID),
  type: z.enum(PRODUCT_DOCUMENT_TYPES),
  fileKey: z.string().min(1).max(512),
  fileName: z.string().trim().min(1).max(255),
  fileSize: z.number().int().positive(),
  mimeType: z.string().trim().min(1).max(128),
  issuingBody: z.string().trim().max(200).optional().nullable(),
  certificateNo: z.string().trim().max(120).optional().nullable(),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  countries: z.array(z.enum(GCC_COUNTRIES)).max(GCC_COUNTRIES.length).default([]),
});

export type RecordProductDocumentState =
  | { ok: true; documentId: string }
  | { ok: false; error: string };

function keyExtension(key: string): string {
  const dot = key.lastIndexOf(".");
  return dot >= 0 ? key.slice(dot).toLowerCase() : "";
}

function calendarDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

export async function recordProductDocumentAction(input: unknown): Promise<RecordProductDocumentState> {
  const { seller, userId } = await requireSellerActionPermission("catalog.manage");
  const t = await getTranslations("sellerCatalog");
  if (!browserDirectUploadsEnabled()) {
    return { ok: false, error: t("productDocuments.errors.uploadsDisabled") };
  }

  const parsed = ProductDocumentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: t("productDocuments.errors.invalidDetails") };
  const data = parsed.data;
  if (!isKeyInUploadNamespace(data.fileKey, { kind: "seller", sellerId: seller.id }, "product-document")) {
    return { ok: false, error: t("productDocuments.errors.foreignKey") };
  }

  const expectedType = PRODUCT_DOCUMENT_POLICY.mediaTypesByExtension[keyExtension(data.fileKey)];
  const declaredType = data.mimeType.split(";")[0]!.trim().toLowerCase();
  if (!expectedType || expectedType !== declaredType) {
    return { ok: false, error: t("productDocuments.errors.typeMismatch") };
  }
  if (data.fileSize > PRODUCT_DOCUMENT_POLICY.maxBytes) {
    return { ok: false, error: t("productDocuments.errors.tooLarge") };
  }

  const validFrom = calendarDate(data.validFrom);
  const validUntil = calendarDate(data.validUntil);
  if ((data.validFrom && !validFrom) || (data.validUntil && !validUntil)) {
    return { ok: false, error: t("productDocuments.errors.invalidDate") };
  }
  if (validFrom && validUntil && validUntil < validFrom) {
    return { ok: false, error: t("productDocuments.errors.validityRange") };
  }
  if (validUntil && validUntil.getTime() <= Date.now()) {
    return { ok: false, error: t("productDocuments.errors.validUntilFuture") };
  }

  const rateLimit = await checkRateLimit(RATE_LIMITS.sellerDocumentUpload, seller.id);
  if (!rateLimit.ok) return { ok: false, error: t("productDocuments.errors.rateLimited") };

  try {
    const document = await recordProductComplianceDocument({
      productId: data.productId,
      sellerId: seller.id,
      actorId: userId,
      type: data.type,
      fileKey: data.fileKey,
      fileName: data.fileName,
      fileSize: data.fileSize,
      mimeType: expectedType,
      issuingBody: data.issuingBody,
      certificateNo: data.certificateNo,
      validFrom,
      validUntil,
      countries: [...new Set(data.countries)] as Country[],
    });
    revalidatePath(`/products/${data.productId}/edit`);
    revalidatePath("/products");
    return { ok: true, documentId: document.id };
  } catch (error) {
    if (error instanceof Error && (error.message.startsWith("Current seller") || error.message === "Product not found")) {
      return { ok: false, error: error.message };
    }
    log.error("seller product document record failed", error, {
      scope: "products.product-documents",
      sellerId: seller.id,
      productId: data.productId,
    });
    return { ok: false, error: t("productDocuments.errors.notRecorded") };
  }
}
