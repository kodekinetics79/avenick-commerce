import { TRADING_SELLER_SELECT, isSellerTrading } from "@avenick/database/seller-visibility";
import { NextResponse } from "next/server";
import { db } from "@avenick/database";
import { z } from "zod";
import { getServerB2BContext } from "@/lib/b2b-server";
import { companyCurrencyForCountry } from "@/lib/company-currency";
import { readJsonBodyLimited, requestBodyErrorStatus } from "@avenick/auth/rate-limit";
import { log } from "@avenick/observability";
import { isCommerceRefusal } from "@/lib/commerce-refusals";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().positive().max(100000) })).min(1).max(500),
});

export async function POST(request: Request) {
  const ctx = await getServerB2BContext();
  if (!ctx) return NextResponse.json({ success: false, error: "Active company account required" }, { status: 401 });
  let body: unknown;
  try {
    body = await readJsonBodyLimited(request);
  } catch (error) {
    const status = requestBodyErrorStatus(error);
    if (status) return NextResponse.json(
      { success: false, error: status === 413 ? "Request body is too large" : "Invalid JSON body" },
      { status },
    );
    throw error;
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid requisition basket" }, { status: 400 });

  const currency = companyCurrencyForCountry(ctx.company.country);
  const products = await db.product.findMany({
    where: { id: { in: [...new Set(parsed.data.items.map((item) => item.productId))] }, deletedAt: null },
    include: {
      prices: { where: { isActive: true, type: "B2B", currency } },
      variants: { where: { isActive: true }, select: { id: true } },
      inventory: { where: { variantId: null }, select: { qty: true, reservedQty: true } },
      seller: { select: { id: true, ...TRADING_SELLER_SELECT } },
    },
  });
  const byId = new Map(products.map((product) => [product.id, product]));

  try {
    const quantities = new Map<string, number>();
    for (const item of parsed.data.items) {
      const quantity = (quantities.get(item.productId) ?? 0) + item.quantity;
      if (quantity > 100000) throw new Error("Combined requisition quantity exceeds the checkout limit");
      quantities.set(item.productId, quantity);
    }
    const lines = parsed.data.items.map((item) => {
      const quantity = quantities.get(item.productId)!;
      const product = byId.get(item.productId);
      if (!product || product.status !== "ACTIVE" || !product.isB2BEnabled || !isSellerTrading(product.seller)) {
        throw new Error("A requisition product is no longer available for B2B ordering");
      }
      if (product.variants.length > 0) throw new Error(`Select a variant for "${product.nameEn}" before reordering`);
      if (quantity < product.moq) throw new Error(`Minimum order quantity for "${product.nameEn}" is ${product.moq}`);
      const available = product.inventory.reduce((sum, stock) => sum + stock.qty - stock.reservedQty, 0);
      if (available < quantity) throw new Error(`Insufficient stock for "${product.nameEn}"`);
      const tier = product.prices
        .filter((price) => price.minQty <= quantity && (price.maxQty == null || quantity <= price.maxQty))
        .sort((a, b) => b.minQty - a.minQty)[0];
      if (!tier) throw new Error(`No active B2B ${currency} price for "${product.nameEn}"`);
      return {
        productId: product.id, slug: product.slug, channel: "B2B" as const, nameEn: product.nameEn, nameAr: product.nameAr,
        sku: product.sku, qty: item.quantity, moq: product.moq, unitPrice: Number(tier.price),
        vatRate: Number(tier.vatRate), sellerId: product.seller.id, currency,
      };
    });
    return NextResponse.json({ success: true, data: { currency, lines } });
  } catch (error) {
    if (isCommerceRefusal(error)) return NextResponse.json({ success: false, error: error.message }, { status: 409 });
    log.error("requisition reprice failed", error, { path: "/api/b2b/requisition-lists/reprice" });
    return NextResponse.json({ success: false, error: "Unable to reprice requisition" }, { status: 500 });
  }
}
