import { auth } from "@/lib/auth-instance";
import { hasDurableCustomerSession } from "@/lib/durable-session";
import { getB2BContext } from "@/lib/b2b";
import { readableOrderScope } from "@/lib/order-access";
import { db, renderCreditNoteXml } from "@avenick/database";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !(await hasDurableCustomerSession(session))) return Response.json({ error: "Sign in required" }, { status: 401 });
  const company = await getB2BContext();
  const { id } = await params;
  const note = await db.creditNote.findFirst({
    where: { id, taxInvoice: { order: readableOrderScope(userId, company?.companyId) } },
    include: { taxInvoice: true },
  });
  // Do not reveal whether another buyer or company owns the identifier.
  if (!note) return Response.json({ error: "Credit note not found" }, { status: 404 });
  const filename = note.creditNoteNo.replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(renderCreditNoteXml(note), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.xml"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
