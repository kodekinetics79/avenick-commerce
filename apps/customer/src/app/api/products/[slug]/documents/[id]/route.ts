import { NextRequest, NextResponse } from "next/server";
import { getApprovedPublicProductDocument } from "@avenick/database";
import { resolveCatalogChannel } from "@/lib/catalog-channel";
import { catalogThrottle } from "@/lib/catalog-throttle";
import { isKeyInUploadNamespace } from "@avenick/utils/browser-upload-policy";
import { isObjectStorageConfigured, presignGetUrl } from "@avenick/utils/s3";

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ slug: string; id: string }> },
) {
  const throttled = await catalogThrottle(req.headers);
  if (throttled) return throttled;

  const wantsB2B = req.nextUrl.searchParams.get("b2b") === "true";
  const resolved = await resolveCatalogChannel(wantsB2B);
  if (!resolved.ok) return resolved.response;

  const { slug, id } = await props.params;
  const document = await getApprovedPublicProductDocument(slug, id, resolved.channel);
  if (!document) {
    return NextResponse.json(
      { success: false, error: "Document not found" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  let target: URL;
  try {
    const fileUrl = document.fileUrl.trim();
    if (!fileUrl) throw new Error("EMPTY_DOCUMENT_URL");
    if (fileUrl.startsWith("private/")) {
      if (
        !isKeyInUploadNamespace(
          fileUrl,
          { kind: "seller", sellerId: document.sellerId },
          "product-document",
        ) ||
        !isObjectStorageConfigured()
      ) {
        throw new Error("INVALID_PRIVATE_DOCUMENT_KEY");
      }
      target = new URL(presignGetUrl(fileUrl, { expiresIn: 60 }));
    } else {
    // Stored document locations are either explicit URLs from object storage or
    // application-root paths. A whitespace-containing prose value such as
    // "file pending" is technically accepted by URL as a relative path, but is
    // not a document location and must not become a misleading redirect.
    if (!fileUrl.startsWith("/") && !/^[a-z][a-z0-9+.-]*:/i.test(fileUrl)) {
      throw new Error("INVALID_DOCUMENT_URL");
    }
    target = new URL(fileUrl, req.nextUrl.origin);
    }
  } catch {
    return NextResponse.json(
      { success: false, error: "Document unavailable" },
      { status: 502, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const sameOriginRelative = document.fileUrl.trim().startsWith("/") && target.origin === req.nextUrl.origin;
  if (
    (!sameOriginRelative && target.protocol !== "https:") ||
    target.username !== "" ||
    target.password !== ""
  ) {
    return NextResponse.json(
      { success: false, error: "Document unavailable" },
      { status: 502, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  return NextResponse.redirect(target, {
    status: 307,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
