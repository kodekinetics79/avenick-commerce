"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { markAllNotificationsRead, markNotificationRead } from "@avenick/database";
import { isRecordId } from "@avenick/utils";
import { signedInBuyerId } from "@/lib/signed-in-buyer";
import { loginPath } from "@/lib/login-path";

async function buyerOrSignIn(): Promise<string> {
  const buyerId = await signedInBuyerId();
  if (!buyerId) redirect(loginPath("/account/notifications"));
  return buyerId;
}

export async function markRead(notificationId: string): Promise<void> {
  const buyerId = await buyerOrSignIn();
  if (!isRecordId(notificationId)) return;
  await markNotificationRead(buyerId, notificationId);
  revalidatePath("/account/notifications");
}

export async function markAllRead(): Promise<void> {
  await markAllNotificationsRead(await buyerOrSignIn());
  revalidatePath("/account/notifications");
}
