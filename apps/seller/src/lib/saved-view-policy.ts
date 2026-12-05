const SAVED_VIEW_PERMISSION = {
  orders: "orders.view",
  products: "catalog.view",
} as const;

export type SavedViewEntity = keyof typeof SAVED_VIEW_PERMISSION;

export function savedViewPermissionForEntity(entity: string): (typeof SAVED_VIEW_PERMISSION)[SavedViewEntity] {
  if (!(entity in SAVED_VIEW_PERMISSION)) throw new Error("Invalid saved-view entity");
  return SAVED_VIEW_PERMISSION[entity as SavedViewEntity];
}
