import { log } from "@avenick/observability";
import { AuditAction, db } from "../index";
import { lockInventoryStockRows, requireCurrentSellerActor } from "./checkout-invariants";
import { generateProductIssues, refreshProductHealth } from "./listing-health";

export async function getSellerInventory(sellerId: string, params: { page?: number; limit?: number; lowStock?: boolean; productId?: string }) {
  const { page = 1, limit = 50, lowStock, productId } = params;
  const skip = (page - 1) * limit;

  const stocks = await db.inventoryStock.findMany({
    where: {
      product: { sellerId, deletedAt: null, ...(productId ? { id: productId } : {}) },
      // lowStock filter is applied post-query below when needed
    },
    skip,
    take: limit,
    include: {
      product: {
        select: { id: true, sku: true, nameEn: true, nameAr: true, status: true, images: { where: { isPrimary: true }, take: 1 } },
      },
      location: { include: { warehouse: { select: { nameEn: true, nameAr: true, type: true } } } },
    },
    orderBy: { qty: "asc" },
  });

  const mapped = stocks.map((s) => ({
    ...s,
    available: s.qty - s.reservedQty,
    isLow: s.qty - s.reservedQty <= s.reorderPoint,
    isOut: s.qty - s.reservedQty <= 0,
  }));

  return lowStock ? mapped.filter((s) => s.isLow) : mapped;
}

export async function adjustInventory(
  stockId: string,
  qty: number,
  type: "IN" | "OUT" | "ADJUSTMENT",
  actorId: string,
  reference?: string,
  notes?: string,
  expectedQty?: number,
) {
  if (!actorId) throw new Error("Inventory adjustment actor is required");
  if (!Number.isInteger(qty) || qty < 0) throw new Error("Inventory quantity must be a non-negative whole number");

  return db.$transaction(async (tx) => {
    const identity = await tx.inventoryStock.findUnique({
      where: { id: stockId },
      include: {
        product: { select: { id: true, sellerId: true } },
        variant: { select: { product: { select: { id: true, sellerId: true } } } },
      },
    });
    if (!identity) throw new Error("Stock record not found");
    const sellerId = identity.product?.sellerId ?? identity.variant?.product.sellerId;
    if (!sellerId) throw new Error("Stock seller identity is missing");
    await requireCurrentSellerActor(tx, actorId, sellerId, "inventory.manage");
    await lockInventoryStockRows(tx, [stockId]);
    const stock = await tx.inventoryStock.findUniqueOrThrow({ where: { id: stockId } });
    if (expectedQty !== undefined && stock.qty !== expectedQty) {
      throw new Error("Inventory changed since this form was loaded; reload and retry");
    }

    const newQty = type === "OUT" ? stock.qty - qty : type === "IN" ? stock.qty + qty : qty;
    if (newQty < stock.reservedQty) {
      throw new Error("Inventory quantity cannot be below reserved quantity");
    }
    const changed = await tx.inventoryStock.updateMany({
      where: { id: stock.id, qty: stock.qty, reservedQty: stock.reservedQty },
      data: { qty: newQty },
    });
    if (changed.count !== 1) throw new Error("Inventory changed concurrently; reload and retry");
    await tx.inventoryMovement.create({ data: { stockId, type, qty, reference, notes, createdBy: actorId } });
    await tx.auditLog.create({
      data: {
        actorId,
        sellerId,
        entityType: "InventoryStock",
        entityId: stockId,
        action: AuditAction.UPDATE,
        before: { qty: stock.qty },
        after: { qty: newQty, movementType: type, quantity: qty, reference },
      },
    });
    return {
      newQty,
      productId: identity.product?.id ?? identity.variant?.product.id ?? null,
    };
  }).then(async (result) => {
    // Derived listing health and the seller's Fix Your Products queue must not
    // keep saying "No stock" after a committed replenishment. These refresh
    // helpers open their own transactions, so they run after the adjustment
    // transaction releases the stock lock. A refresh failure is observable in
    // the page's product signal on the next write and never reverses the stock.
    if (result.productId) {
      try {
        await refreshProductHealth(result.productId);
        await generateProductIssues(result.productId);
      } catch (error) {
        // The receipt already committed. Reporting failure invites a retry
        // that would apply an IN/OUT movement twice.
        log.error("inventory listing health refresh failed", error, { scope: "inventory", productId: result.productId });
      }
    }
    return result.newQty;
  });
}
