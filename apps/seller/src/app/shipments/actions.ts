"use server";

import { revalidatePath } from "next/cache";
import { requireSellerActionPermission as requireSellerPermission } from "@/lib/auth";
import { advanceSellerShipment, createSellerShipment, updateSellerShipmentDetails } from "@avenick/database";
import { isRecordId } from "@avenick/utils";
import { redirect } from "next/navigation";
import { shipmentFormError, type ShipmentFormState } from "./form-state";

async function currentSeller() {
  try { return await requireSellerPermission("shipments.manage"); }
  catch (error) {
    if (error instanceof Error && error.message.startsWith("Seller permission required:")) return null;
    throw error; // preserve authentication redirects and unexpected failures
  }
}

export async function createShipment(orderId: string, _state: ShipmentFormState, formData: FormData): Promise<ShipmentFormState> {
  const context = await currentSeller();
  if (!context) return { error: "permission" };
  const { seller, userId } = context;
  if (!isRecordId(orderId)) return { error: "invalid" };
  const carrier = formData.get("carrier");
  const trackingNumber = formData.get("trackingNumber");
  if (typeof carrier !== "string" || typeof trackingNumber !== "string") return { error: "invalid" };
  try {
    await createSellerShipment({ orderId, sellerId: seller.id, actorId: userId, carrier, trackingNumber });
  } catch (error) { return { error: shipmentFormError(error) }; }
  revalidatePath("/shipments");
  revalidatePath(`/orders/${orderId}`);
  redirect("/shipments");
}

export async function advanceShipment(id: string, expectedStatus: string, _state: ShipmentFormState, formData: FormData): Promise<ShipmentFormState> {
  const context = await currentSeller();
  if (!context) return { error: "permission" };
  const { seller, userId } = context;
  const occurredAt = formData.get("occurredAt");
  if (occurredAt !== null && typeof occurredAt !== "string") return { error: "invalid" };
  let orderId: string;
  try { orderId = await advanceSellerShipment({ id, sellerId: seller.id, actorId: userId, expectedStatus, occurredAt: occurredAt || undefined }); }
  catch (error) { return { error: shipmentFormError(error) }; }
  revalidatePath("/shipments");
  revalidatePath("/orders");
  revalidatePath(`/orders/${orderId}`);
  // A successful transition replaces the status-keyed form. Navigate to the
  // freshly rendered shipment list instead of returning action state to the
  // form that is being removed; otherwise the old form can remain pending.
  redirect("/shipments");
}

export async function updateShipmentDetails(id: string, expectedCarrier: string | null, expectedTrackingNumber: string | null, expectedUpdatedAt: string, _state: ShipmentFormState, formData: FormData): Promise<ShipmentFormState> {
  const context = await currentSeller();
  if (!context) return { error: "permission" };
  const { seller, userId } = context;
  if (!isRecordId(id)) return { error: "invalid" };
  const carrier = formData.get("carrier");
  const trackingNumber = formData.get("trackingNumber");
  if (typeof carrier !== "string" || typeof trackingNumber !== "string") return { error: "invalid" };
  try { await updateSellerShipmentDetails({ id, sellerId: seller.id, actorId: userId, carrier, trackingNumber, expectedCarrier, expectedTrackingNumber, expectedUpdatedAt }); }
  catch (error) { return { error: shipmentFormError(error) }; }
  revalidatePath("/shipments");
  return { saved: true };
}
