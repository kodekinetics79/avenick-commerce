"use server";

import { revalidatePath } from "next/cache";
import { requireSellerActionPermission as requireSellerPermission } from "@/lib/auth";
import { advanceSellerShipment, createSellerShipment, updateSellerShipmentDetails } from "@avenick/database";
import { isRecordId } from "@avenick/utils";
import { redirect } from "next/navigation";

export async function createShipment(orderId: string, formData: FormData) {
  const { seller, userId } = await requireSellerPermission("shipments.manage");
  if (!isRecordId(orderId)) throw new Error("Invalid order");
  const carrier = formData.get("carrier");
  const trackingNumber = formData.get("trackingNumber");
  if (typeof carrier !== "string" || typeof trackingNumber !== "string") throw new Error("Invalid shipment details");
  await createSellerShipment({ orderId, sellerId: seller.id, actorId: userId, carrier, trackingNumber });
  revalidatePath("/shipments");
  revalidatePath(`/orders/${orderId}`);
  redirect("/shipments");
}

export async function advanceShipment(id: string, expectedStatus: string) {
  const { seller, userId } = await requireSellerPermission("shipments.manage");
  await advanceSellerShipment({ id, sellerId: seller.id, actorId: userId, expectedStatus });
  revalidatePath("/shipments");
}

export async function updateShipmentDetails(id: string, expectedCarrier: string | null, expectedTrackingNumber: string | null, expectedUpdatedAt: string, formData: FormData) {
  const { seller, userId } = await requireSellerPermission("shipments.manage");
  if (!isRecordId(id)) throw new Error("Invalid shipment");
  const carrier = formData.get("carrier");
  const trackingNumber = formData.get("trackingNumber");
  if (typeof carrier !== "string" || typeof trackingNumber !== "string") throw new Error("Invalid shipment details");
  await updateSellerShipmentDetails({ id, sellerId: seller.id, actorId: userId, carrier, trackingNumber, expectedCarrier, expectedTrackingNumber, expectedUpdatedAt });
  revalidatePath("/shipments");
}
