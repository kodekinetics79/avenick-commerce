export interface InventoryQuantity {
  qty: number;
  reservedQty: number;
}

export interface CatalogInventoryShape {
  inventory?: InventoryQuantity[];
  variants?: { inventory?: InventoryQuantity[] }[];
}

export function catalogAvailableQty(product: CatalogInventoryShape): number {
  const sumRows = (rows: InventoryQuantity[] | undefined) =>
    rows?.reduce((sum, row) => sum + row.qty - row.reservedQty, 0) ?? 0;

  return sumRows(product.inventory)
    + (product.variants?.reduce((sum, variant) => sum + sumRows(variant.inventory), 0) ?? 0);
}
