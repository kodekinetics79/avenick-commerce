"use server";

import { revalidatePath } from "next/cache";
import { AuditAction, db, requireCurrentSellerActor } from "@avenick/database";
import { requireSellerActionPermission, requireSellerSession } from "@/lib/auth";
import { savedViewPermissionForEntity, type SavedViewEntity } from "@/lib/saved-view-policy";

const ENTITIES = ["orders", "products"] as const;
type Entity = SavedViewEntity;

function pathFor(entity: Entity) {
  return entity === "orders" ? "/orders" : "/products";
}

/** Save the current filter/sort (a URL query string) as a named view. */
export async function createSavedView(entity: string, name: string, query: string): Promise<void> {
  if (!(ENTITIES as readonly string[]).includes(entity)) throw new Error("Invalid entity");
  const permission = savedViewPermissionForEntity(entity);
  const { seller, userId } = await requireSellerActionPermission(permission);
  const clean = name.trim().slice(0, 40);
  if (!clean) throw new Error("Name required");

  // Normalize: strip a leading "?" so apply can re-prepend consistently.
  const q = query.replace(/^\?/, "").slice(0, 300);

  await db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, userId, seller.id, permission);
    const view = await tx.savedView.create({ data: { sellerId: seller.id, entity, name: clean, query: q } });
    await tx.auditLog.create({ data: { actorId: userId, sellerId: seller.id, entityType: "SavedView", entityId: view.id, action: AuditAction.CREATE, after: { entity, name: clean } } });
  });
  revalidatePath(pathFor(entity as Entity));
}

export async function deleteSavedView(id: string): Promise<void> {
  const { seller, userId } = await requireSellerSession();
  const entity = await db.$transaction(async (tx) => {
    const view = await tx.savedView.findFirst({ where: { id, sellerId: seller.id } });
    if (!view) return null;
    const permission = savedViewPermissionForEntity(view.entity);
    await requireCurrentSellerActor(tx, userId, seller.id, permission);
    await tx.savedView.delete({ where: { id } });
    await tx.auditLog.create({ data: { actorId: userId, sellerId: seller.id, entityType: "SavedView", entityId: id, action: AuditAction.DELETE, before: { entity: view.entity, name: view.name } } });
    return view.entity as Entity;
  });
  if (entity) revalidatePath(pathFor(entity));
}
