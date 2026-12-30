import { getBuyerInvoiceXml } from "@avenick/database";
import { invoiceBuyer } from "@/lib/invoice-buyer";

export const dynamic = "force-dynamic";

/** The buyer's XML. `?document=` picks one of the invoice's documents, such as a credit note. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const buyer = await invoiceBuyer();
  if (!buyer) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await params;
  const documentId = new URL(request.url).searchParams.get("document") || undefined;
  const file = await getBuyerInvoiceXml(id, buyer, documentId);
  // Do not reveal whether another buyer or company owns the identifier.
  if (!file) return Response.json({ error: "Invoice not found" }, { status: 404 });
  // Suppliers share numbers, so the file also carries whose it is.
  const filename = [file.number, file.supplierVatNumber].filter(Boolean).join("-").replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(file.xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.xml"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
