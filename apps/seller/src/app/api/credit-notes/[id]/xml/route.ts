import { db, renderCreditNoteXml } from "@avenick/database";
import { getServerSellerContext, sellerHasPermission } from "@/lib/seller-server";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getServerSellerContext();
  if (!ctx) return Response.json({ error: "Seller account required" }, { status: 401 });
  if (!sellerHasPermission(ctx, "finance.view")) {
    return Response.json({ error: "Finance-view permission required" }, { status: 403 });
  }
  const { id } = await params;
  const note = await db.creditNote.findFirst({
    where: { id, sellerId: ctx.seller.id },
    include: { taxInvoice: true },
  });
  if (!note) return Response.json({ error: "Credit note not found" }, { status: 404 });
  return new Response(renderCreditNoteXml(note), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${note.creditNoteNo.replace(/[^A-Za-z0-9._-]/g, "_")}.xml"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
