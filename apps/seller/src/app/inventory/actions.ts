"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { adjustInventory, db } from "@avenick/database";
import { requireSellerActionPermission } from "@/lib/auth";
import { z } from "zod";

const AdjustmentSchema = z.object({
  expectedQty: z.number().int().min(0).max(10_000_000),
  quantity: z.coerce.number().int().min(0).max(10_000_000),
  type: z.enum(["IN", "OUT", "ADJUSTMENT"]),
  reference: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
});

export async function adjustSellerStockAction(stockId: string, formData: FormData) {
  let failure = "";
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
    if (!parsed.success) {
      failure = parsed.error.issues[0]?.message ?? "Check the stock figures";
    } else {
      await adjustInventory(stockId, parsed.data.quantity, parsed.data.type, userId, parsed.data.reference, parsed.data.notes, parsed.data.expectedQty);
      revalidatePath("/inventory");
      revalidatePath("/products");
      revalidatePath("/issues");
      revalidatePath("/reports");
      redirect(`/inventory?stockDone=${encodeURIComponent(stockId)}`);
    }
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    const message = error instanceof Error ? error.message : "";
    failure = message.startsWith("Current seller") || message.startsWith("Seller permission required:")
      ? message
      : message || "Stock was not changed";
  }
  redirect(`/inventory?stockError=${encodeURIComponent(failure)}`);
}
