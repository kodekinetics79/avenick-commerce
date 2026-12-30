import { getCurrentAdmin } from "@/lib/auth";
import { db, renderCreditNoteXml } from "@avenick/database";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getCurrentAdmin())) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await params;
  const note = await db.creditNote.findUnique({ where: { id }, include: { taxInvoice: true } });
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
