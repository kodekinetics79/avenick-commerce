import { NextResponse } from "next/server";
import { notFound } from "next/navigation";
import { db } from "@avenick/database";
import { isRecordId } from "@avenick/utils";
import { isKeyInUploadNamespace } from "@avenick/utils/browser-upload-policy";
import { portalUrl } from "@avenick/utils/portal-config";
import { isObjectStorageConfigured, presignGetUrl } from "@avenick/utils/s3";
import { requireAdminSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" } as const;

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  if (!isRecordId(id)) notFound();
  await requireAdminSession();

  const document = await db.productComplianceDocument.findUnique({
    where: { id },
    select: { fileUrl: true, sellerId: true },
  });
  if (!document) notFound();
  const fileUrl = document.fileUrl.trim();

  if (isKeyInUploadNamespace(fileUrl, { kind: "seller", sellerId: document.sellerId }, "product-document")) {
    if (!isObjectStorageConfigured()) {
      return new NextResponse("File storage is unavailable.", { status: 503, headers: NO_STORE });
    }
    return NextResponse.redirect(presignGetUrl(fileUrl, { expiresIn: 60 }), { status: 302, headers: NO_STORE });
  }

  if (fileUrl.startsWith("/") && !fileUrl.startsWith("//")) {
    const customerUrl = portalUrl("customer", fileUrl);
    if (!customerUrl) return new NextResponse("Customer portal URL is unavailable.", { status: 503, headers: NO_STORE });
    return NextResponse.redirect(customerUrl, { status: 302, headers: NO_STORE });
  }
  try {
    const target = new URL(fileUrl);
    if (target.protocol === "https:" && !target.username && !target.password) {
      return NextResponse.redirect(target, { status: 302, headers: NO_STORE });
    }
  } catch {
    // Invalid legacy references fall through to the explicit refusal below.
  }
  return new NextResponse("This product document cannot be opened.", { status: 409, headers: NO_STORE });
}
