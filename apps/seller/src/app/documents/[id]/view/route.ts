import { NextResponse } from "next/server";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { db } from "@avenick/database";
import { isRecordId } from "@avenick/utils";
import {
  UPLOAD_POLICIES,
  browserDirectUploadsEnabled,
  isKeyInUploadNamespace,
} from "@avenick/utils/browser-upload-policy";
import { presignGetUrl } from "@avenick/utils/s3";
import {
  ONBOARDING_SELLER_STATUSES,
  requireSellerActionAnyPermission as requireSellerAnyPermission,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Open a compliance document.
 *
 * SellerDocument.fileUrl holds an object KEY under the seller's private
 * prefix, not a URL: the bucket serves nothing under private/ anonymously, so
 * the only way to read the file is a presigned GET minted here, for this
 * seller, for a few minutes. The redirect is marked no-store so the signed
 * URL is not kept by any cache between the seller and the browser.
 *
 * Rows that predate the upload path (seed data) hold an absolute URL instead;
 * only credential-free HTTPS links remain readable as legacy locations.
 */
const NO_STORE = { "cache-control": "no-store" } as const;

/**
 * Legacy links must use HTTPS without embedded credentials. Private evidence
 * must not be redirected onto plaintext transport, and URL userinfo is never
 * needed to open a document. Malformed legacy locations receive 409.
 */
function isFollowableLink(fileUrl: string): boolean {
  if (!/^https:\/\//i.test(fileUrl)) return false;
  try {
    const url = new URL(fileUrl);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  if (!isRecordId(params.id)) notFound();
  // These bodies are read by the seller in a browser tab, so they are written
  // in the reader's language like every other refusal in this portal.
  const t = await getTranslations("sellerRelations");

  // A seller under review may read what they have filed. The permission
  // failure is answered here as 403 rather than left to bubble as a 500;
  // the status redirect (NEXT_REDIRECT) must propagate untouched.
  let sellerId: string;
  try {
    const context = await requireSellerAnyPermission(["documents.view", "documents.manage"], {
      allowedSellerStatuses: ONBOARDING_SELLER_STATUSES,
    });
    sellerId = context.seller.id;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Seller permission required:")) {
      return new NextResponse(t("documentView.forbidden"), {
        status: 403,
        headers: NO_STORE,
      });
    }
    throw error;
  }

  // Scoped by sellerId in the query itself: another seller's id is simply not found.
  const document = await db.sellerDocument.findFirst({
    where: { id: params.id, sellerId },
    select: { fileUrl: true },
  });
  if (!document) notFound();

  const extension = document.fileUrl.slice(document.fileUrl.lastIndexOf("."));
  if (
    isKeyInUploadNamespace(document.fileUrl, { kind: "seller", sellerId }, "seller-document") &&
    UPLOAD_POLICIES["seller-document"].mediaTypesByExtension[extension]
  ) {
    if (!browserDirectUploadsEnabled()) {
      return new NextResponse(t("documentView.storageUnavailable"), {
        status: 503,
        headers: NO_STORE,
      });
    }
    // The helper's default TTL (minutes, not hours) is the whole lifetime of
    // this link; the browser follows it immediately.
    return NextResponse.redirect(presignGetUrl(document.fileUrl), {
      status: 302,
      headers: NO_STORE,
    });
  }

  if (isFollowableLink(document.fileUrl)) {
    return NextResponse.redirect(document.fileUrl, { status: 302, headers: NO_STORE });
  }

  // Neither a key this seller owns nor a link: the row cannot be opened, and
  // saying so beats a redirect to nowhere.
  return new NextResponse(t("documentView.unopenable"), {
    status: 409,
    headers: NO_STORE,
  });
}
