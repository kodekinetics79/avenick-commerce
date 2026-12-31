"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { checkRateLimit } from "@avenick/auth/rate-limit";
import { recordCompanyDocument } from "@avenick/database";
import { log } from "@avenick/observability";
import { UPLOAD_POLICIES, browserDirectUploadsEnabled, isKeyInUploadNamespace } from "@avenick/utils/browser-upload-policy";
import { actionT } from "@/components/b2b/action-i18n";
import { getCompanyDocumentAccess } from "./access";

const POLICY = UPLOAD_POLICIES["company-document"];
/** Every record is one admin review item. */
const RECORD_RATE_LIMIT = { name: "company-document-upload", limit: 30, windowMs: 60 * 60_000 };

const Schema = z.object({
  type: z.enum(["COMMERCIAL_REGISTRATION", "VAT_CERTIFICATE"]),
  fileKey: z.string().min(1).max(512),
  fileName: z.string().trim().min(1).max(255),
  fileSize: z.number().int().positive(),
  mimeType: z.string().trim().min(1).max(128),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export type RecordCompanyDocumentState = { ok: true } | { ok: false; error: string };

/**
 * Record a file the browser has just PUT to the presigned URL. The browser
 * reports every field, so each is checked again against what was signed for
 * THIS administrator's company.
 */
export async function recordCompanyDocumentAction(raw: unknown): Promise<RecordCompanyDocumentState> {
  const t = await actionT();
  const access = await getCompanyDocumentAccess();
  if (!access) return { ok: false, error: t("act.companyDocs.adminOnly") };
  if (!browserDirectUploadsEnabled()) return { ok: false, error: t("companyDocs.storageUnavailable") };

  const parsed = Schema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: t("act.companyDocs.invalid") };
  const input = parsed.data;

  if (!isKeyInUploadNamespace(input.fileKey, { kind: "company", companyId: access.companyId }, "company-document")) {
    return { ok: false, error: t("act.companyDocs.foreignKey") };
  }
  const mimeType = POLICY.mediaTypesByExtension[input.fileKey.slice(input.fileKey.lastIndexOf("."))];
  if (!mimeType || input.mimeType.split(";")[0]!.trim().toLowerCase() !== mimeType) {
    return { ok: false, error: t("act.companyDocs.invalid") };
  }
  if (input.fileSize > POLICY.maxBytes) return { ok: false, error: t("act.companyDocs.invalid") };

  let expiryDate: Date | null = null;
  if (input.expiryDate) {
    expiryDate = new Date(`${input.expiryDate}T00:00:00.000Z`);
    if (
      Number.isNaN(expiryDate.getTime()) ||
      expiryDate.toISOString().slice(0, 10) !== input.expiryDate ||
      expiryDate.getTime() <= Date.now()
    ) {
      return { ok: false, error: t("act.companyDocs.expiry") };
    }
  }

  if (!(await checkRateLimit(RECORD_RATE_LIMIT, access.companyId)).ok) {
    return { ok: false, error: t("act.companyDocs.rateLimited") };
  }

  try {
    await recordCompanyDocument({
      companyId: access.companyId,
      actorId: access.userId,
      type: input.type,
      fileKey: input.fileKey,
      fileName: input.fileName,
      fileSize: input.fileSize,
      mimeType,
      expiryDate,
    });
  } catch (error) {
    log.error("company document record failed", error, { scope: "b2b.company.documents", companyId: access.companyId });
    return { ok: false, error: t("act.companyDocs.failed") };
  }
  revalidatePath("/b2b/company/documents");
  revalidatePath("/b2b/company/complete");
  revalidatePath("/b2b/register");
  return { ok: true };
}
