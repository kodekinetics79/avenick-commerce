import { getCurrentAdmin } from "@/lib/auth";
import { db } from "@avenick/database";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getCurrentAdmin())) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await params;
  const invoice = await db.taxInvoice.findFirst({
    where: { id, OR: [{ issuedAt: { not: null } }, { submissionStatus: { in: ["REPORTED", "CLEARED"] } }] },
    select: { invoiceNo: true, signedXml: true, unsignedXml: true },
  });
  const xml = invoice?.signedXml ?? invoice?.unsignedXml;
  if (!invoice || !xml) return Response.json({ error: "Invoice not found" }, { status: 404 });
  const filename = (invoice.invoiceNo ?? "invoice").replace(/[^A-Za-z0-9._-]/g, "_");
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
