"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { MessagingRefusal, replyToThreadAsBuyer, startBuyerThread } from "@avenick/database";
import { checkRateLimit, RATE_LIMITS } from "@avenick/auth/rate-limit";
import { log } from "@avenick/observability";
import { isRecordId } from "@avenick/utils";
import { signedInBuyerId } from "@/lib/signed-in-buyer";
import { loginPath } from "@/lib/login-path";

export type MessageFormState = { ok?: boolean; error?: string; message?: string };
export type ThreadTarget = { sellerId: string; orderId?: string | null; productId?: string | null };

const NEW_THREAD_LIMIT = { name: "buyer-message-start", limit: 10, windowMs: 60 * 60 * 1000 };

type Translate = Awaited<ReturnType<typeof getTranslations>>;

function failure(error: unknown, t: Translate): MessageFormState {
  if (error instanceof MessagingRefusal) return { error: error.message };
  log.error("buyer message failed", error, { path: "/account/messages" });
  return { error: t("errors.failed") };
}

export async function startThread(
  target: ThreadTarget,
  _state: MessageFormState,
  formData: FormData,
): Promise<MessageFormState> {
  const t = await getTranslations("inbox");
  const { sellerId } = target;
  const orderId = target.orderId || null;
  const productId = target.productId || null;
  if (![sellerId, orderId ?? sellerId, productId ?? sellerId].every(isRecordId)) return { error: t("errors.failed") };

  const buyerId = await signedInBuyerId();
  if (!buyerId) {
    const query = new URLSearchParams({ sellerId, ...(orderId && { orderId }), ...(productId && { productId }) });
    redirect(loginPath(`/account/messages/new?${query}`));
  }
  if (!(await checkRateLimit(NEW_THREAD_LIMIT, buyerId)).ok) return { error: t("errors.rateLimited") };

  let threadId: string;
  try {
    const result = await startBuyerThread({ buyerId, sellerId, orderId, productId, body: String(formData.get("body") ?? "") });
    threadId = result.thread.id;
  } catch (error) {
    return failure(error, t);
  }
  revalidatePath("/account/messages");
  redirect(`/account/messages/${threadId}`);
}

export async function replyThread(
  threadId: string,
  _state: MessageFormState,
  formData: FormData,
): Promise<MessageFormState> {
  const t = await getTranslations("inbox");
  if (!isRecordId(threadId)) return { error: t("errors.failed") };
  const buyerId = await signedInBuyerId();
  if (!buyerId) redirect(loginPath(`/account/messages/${threadId}`));
  if (!(await checkRateLimit(RATE_LIMITS.messageReply, `buyer:${buyerId}`)).ok) {
    return { error: t("errors.rateLimited") };
  }
  try {
    await replyToThreadAsBuyer({ threadId, buyerId, body: String(formData.get("body") ?? "") });
  } catch (error) {
    return failure(error, t);
  }
  revalidatePath(`/account/messages/${threadId}`);
  return { ok: true, message: t("messages.sent") };
}
