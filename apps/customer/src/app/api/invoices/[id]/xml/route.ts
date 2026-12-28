import { auth } from "@/lib/auth-instance";
import { hasDurableCustomerSession } from "@/lib/durable-session";
import { getB2BContext } from "@/lib/b2b";
import { readableOrderScope } from "@/lib/order-access";
import { db } from "@avenick/database";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !(await hasDurableCustomerSession(session))) return Response.json({ error: "Sign in required" }, { status: 401 });
  const company = await getB2BContext();
  const { id } = await params;
  const invoice = await db.taxInvoice.findFirst({
    where: {
      id,
      submissionStatus: { in: ["REPORTED", "CLEARED"] },
      order: readableOrderScope(userId, company?.companyId),
    },
    select: { invoiceNo: true, signedXml: true },
  });
  // Do not reveal whether another buyer or company owns the identifier.
  if (!invoice?.signedXml) return Response.json({ error: "Invoice not found" }, { status: 404 });
  const filename = (invoice.invoiceNo ?? "invoice").replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(invoice.signedXml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.xml"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
