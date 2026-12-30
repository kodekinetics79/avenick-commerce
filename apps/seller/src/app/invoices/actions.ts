"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { saveSellerZatcaConfiguration } from "@avenick/database";
import { log } from "@avenick/observability";
import { z } from "zod";
import { requireSellerActionPermission } from "@/lib/auth";

export type DeviceActionState = { ok?: boolean; error?: string };

const schema = z.object({
  deviceSerial: z.string().trim().min(1).max(128),
  environment: z.enum(["SANDBOX", "PRODUCTION"]),
  enabled: z.boolean(),
});

export async function saveZatcaDeviceAction(
  _prev: DeviceActionState,
  formData: FormData,
): Promise<DeviceActionState> {
  const t = await getTranslations("sellerRelations.invoices");
  let actor: Awaited<ReturnType<typeof requireSellerActionPermission>>;
  try {
    actor = await requireSellerActionPermission("settings.manage");
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Seller permission required")) {
      return { error: t("devicePermission") };
    }
    throw error;
  }
  const parsed = schema.safeParse({
    deviceSerial: formData.get("deviceSerial"),
    environment: formData.get("environment"),
    enabled: formData.get("enabled") === "on",
  });
  if (!parsed.success) return { error: t("deviceInvalid") };
  try {
    await saveSellerZatcaConfiguration({ actorId: actor.userId, sellerId: actor.seller.id, ...parsed.data });
  } catch (error) {
    log.error("seller ZATCA device save failed", error, { scope: "invoices.actions", sellerId: actor.seller.id });
    return { error: t("deviceSaveFailed") };
  }
  revalidatePath("/invoices");
  return { ok: true };
}
