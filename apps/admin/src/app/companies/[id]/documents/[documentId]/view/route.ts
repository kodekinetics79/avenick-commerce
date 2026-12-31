import { NextResponse } from "next/server";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { findCompanyDocumentForReview } from "@avenick/database";
import { isRecordId } from "@avenick/utils";
import { browserDirectUploadsEnabled, isKeyInUploadNamespace } from "@avenick/utils/browser-upload-policy";
import { presignGetUrl } from "@avenick/utils/s3";
import { requireAdminSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" } as const;

/**
 * Open a buyer company's document for review: a short-lived presigned GET of
 * the private object, after checking the key against the row's own company.
 */
export async function GET(_request: Request, props: { params: Promise<{ id: string; documentId: string }> }) {
  const { id, documentId } = await props.params;
  if (!isRecordId(id) || !isRecordId(documentId)) notFound();
  const { userId } = await requireAdminSession();

  const document = await findCompanyDocumentForReview(documentId, userId);
  if (!document || document.companyId !== id) notFound();

  const t = await getTranslations("adminCompanyDocuments");
  if (!isKeyInUploadNamespace(document.fileUrl, { kind: "company", companyId: document.companyId }, "company-document")) {
    return new NextResponse(t("errors.unopenable"), { status: 409, headers: NO_STORE });
  }
  if (!browserDirectUploadsEnabled()) {
    return new NextResponse(t("errors.storageUnavailable"), { status: 503, headers: NO_STORE });
  }
  return NextResponse.redirect(presignGetUrl(document.fileUrl), { status: 302, headers: NO_STORE });
}
