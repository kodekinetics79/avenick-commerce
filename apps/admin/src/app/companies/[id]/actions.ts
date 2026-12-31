"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { DocumentNotPendingError, reviewCompanyDocument } from "@avenick/database";
import { requireAdminSession } from "@/lib/auth";

const ReviewSchema = z.object({
  documentId: z.string().min(1).max(64),
  status: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().trim().max(500).optional(),
});

export type ReviewCompanyDocumentResult = { ok: true } | { ok: false; error: string };

export async function reviewCompanyDocumentAction(raw: unknown): Promise<ReviewCompanyDocumentResult> {
  const { userId } = await requireAdminSession();
  const t = await getTranslations("adminCompanyDocuments");
  const parsed = ReviewSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: t("errors.invalid") };
  const { documentId, status, reason } = parsed.data;
  if (status === "REJECTED" && !reason) return { ok: false, error: t("errors.reasonRequired") };

  try {
    const decided = await reviewCompanyDocument(documentId, status, userId, reason);
    revalidatePath(`/companies/${decided.companyId}`);
    return { ok: true };
  } catch (error) {
    if (error instanceof DocumentNotPendingError) return { ok: false, error: t("errors.alreadyDecided") };
    return { ok: false, error: t("errors.failed") };
  }
}
