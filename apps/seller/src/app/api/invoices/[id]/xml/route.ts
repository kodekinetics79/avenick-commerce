import { db, invoiceDocuments } from "@avenick/database";
import { getServerSellerContext, sellerHasPermission } from "@/lib/seller-server";

export const dynamic = "force-dynamic";

const ACCEPTED: ("REPORTED" | "CLEARED")[] = ["REPORTED", "CLEARED"];
// Cross-seller and missing invoices deliberately look identical.
const notFound = () => Response.json({ error: "Invoice not found" }, { status: 404 });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getServerSellerContext();
  if (!ctx) return Response.json({ error: "Seller account required" }, { status: 401 });
  if (!sellerHasPermission(ctx, "finance.view")) {
    return Response.json({ error: "Finance-view permission required" }, { status: 403 });
  }
  const { id } = await params;
  const documentId = new URL(request.url).searchParams.get("document");
  const invoice = await db.taxInvoice.findFirst({
    where: { id, sellerId: ctx.seller.id, ...(documentId ? {} : { submissionStatus: { in: ACCEPTED } }) },
    select: { invoiceNo: true, signedXml: true, _count: { select: { zatcaDocuments: true } } },
  });
  if (!invoice) return notFound();
  const where = { taxInvoiceId: id, supplierKey: ctx.seller.id, status: { in: ACCEPTED } };
  const select = { documentKey: true, number: true, status: true, signedXml: true, clearedXml: true } as const;
  const document = documentId
    ? await db.zatcaDocument.findFirst({ where: { ...where, id: documentId }, select })
    : invoiceDocuments({
        zatcaDocuments: await db.zatcaDocument.findMany({
          where: { ...where, documentKey: { startsWith: "INVOICE:" } },
          select,
        }),
      }).at(-1);
  // A cleared invoice is the authority's copy and nothing else. A record from
  // before signed documents has only what the invoice row holds.
  const xml = document
    ? document.status === "CLEARED"
      ? document.clearedXml
      : document.signedXml
    : !documentId && !invoice._count.zatcaDocuments
      ? invoice.signedXml
      : null;
  if (!xml) return notFound();
  const filename = (document?.number ?? invoice.invoiceNo ?? "invoice").replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.xml"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
