"use server";

import { revalidatePath } from "next/cache";
import { adjustInventory, db } from "@avenick/database";
import { requireSellerActionPermission } from "@/lib/auth";
import { z } from "zod";

const AdjustmentSchema = z.object({
  // This is a concurrency token for an existing row, not a movement input.
  // Large historical rows must remain correctable; the requested quantity and
  // the resulting absolute quantity are bounded separately below.
  expectedQty: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  // Number("") is 0, which would set the stock to nothing.
  quantity: z.string().trim().min(1).transform(Number).pipe(z.number().int().min(0).max(10_000_000)),
  type: z.enum(["IN", "OUT", "ADJUSTMENT"]),
  reference: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
});

export type SellerStockErrorCode = "invalid" | "stale" | "reserved" | "notFound" | "unknown";

export type SellerStockActionState = { saved: true } | { error: SellerStockErrorCode };

function stockFailureCode(error: unknown): SellerStockErrorCode {
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("Current seller") || message.startsWith("Seller permission required:")) return "unknown";
  if (message === "Inventory changed since this form was loaded; reload and retry") return "stale";
  if (message === "Inventory changed concurrently; reload and retry") return "stale";
  if (message === "Inventory quantity cannot be below reserved quantity") return "reserved";
  if (message === "Stock record not found" || message === "Unknown stock record") return "notFound";
  if (message === "Inventory quantity must be a non-negative whole number") return "invalid";
  return "unknown";
}

export async function adjustSellerStockAction(stockId: string, _previous: SellerStockActionState | null, formData: FormData): Promise<SellerStockActionState> {
  try {
    const parsedId = z.string().regex(/^c[a-z0-9]{20,}$/i).safeParse(stockId);
    if (!parsedId.success) throw new Error("Unknown stock record");
    const { seller, userId } = await requireSellerActionPermission("inventory.manage");
    const owned = await db.inventoryStock.findFirst({
      where: { id: stockId, product: { sellerId: seller.id, deletedAt: null } },
      select: { id: true },
    });
    if (!owned) throw new Error("Stock record not found in this seller catalog");
    const parsed = AdjustmentSchema.safeParse({
      expectedQty: formData.has("expectedQty") ? Number(formData.get("expectedQty")) : undefined,
      quantity: formData.get("quantity"),
      type: formData.get("type"),
      reference: formData.get("reference") || undefined,
      notes: formData.get("notes") || undefined,
    });
    if (!parsed.success) return { error: "invalid" };
    await adjustInventory(stockId, parsed.data.quantity, parsed.data.type, userId, parsed.data.reference, parsed.data.notes, parsed.data.expectedQty);
    revalidatePath("/inventory");
    revalidatePath("/products");
    revalidatePath("/issues");
    revalidatePath("/reports");
    return { saved: true };
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    return { error: stockFailureCode(error) };
  }
}
