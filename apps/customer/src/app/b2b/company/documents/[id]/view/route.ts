import { NextResponse } from "next/server";
import { notFound } from "next/navigation";
import { findCompanyDocumentForOwner } from "@avenick/database";
import { isRecordId } from "@avenick/utils";
import { browserDirectUploadsEnabled, isKeyInUploadNamespace } from "@avenick/utils/browser-upload-policy";
import { presignGetUrl } from "@avenick/utils/s3";
import { actionT } from "@/components/b2b/action-i18n";
import { getCompanyDocumentAccess } from "../../access";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" } as const;

/**
 * Open one of the company's own documents. The row holds a private object key;
 * the only way to read it is a short-lived presigned GET minted here.
 */
export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  if (!isRecordId(id)) notFound();
  const access = await getCompanyDocumentAccess();
  // Another company's document is simply not found.
  const document = access ? await findCompanyDocumentForOwner(id, access.userId) : null;
  if (!document) notFound();

  const t = await actionT();
  if (!isKeyInUploadNamespace(document.fileUrl, { kind: "company", companyId: document.companyId }, "company-document")) {
    return new NextResponse(t("act.companyDocs.unopenable"), { status: 409, headers: NO_STORE });
  }
  if (!browserDirectUploadsEnabled()) {
    return new NextResponse(t("companyDocs.storageUnavailable"), { status: 503, headers: NO_STORE });
  }
  return NextResponse.redirect(presignGetUrl(document.fileUrl), { status: 302, headers: NO_STORE });
}
