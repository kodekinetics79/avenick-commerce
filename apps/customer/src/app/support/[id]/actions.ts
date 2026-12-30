"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { replyToBuyerSupportTicket, SupportRefusal } from "@avenick/database";
import { checkRateLimit, RATE_LIMITS } from "@avenick/auth/rate-limit";
import { log } from "@avenick/observability";
import { isRecordId } from "@avenick/utils";
import { signedInBuyerId } from "@/lib/signed-in-buyer";
import { loginPath } from "@/lib/login-path";

export type TicketReplyState = { ok?: boolean; error?: string; message?: string };

export async function replyTicket(
  ticketId: string,
  _state: TicketReplyState,
  formData: FormData,
): Promise<TicketReplyState> {
  const t = await getTranslations("inbox");
  if (!isRecordId(ticketId)) return { error: t("errors.failed") };
  const userId = await signedInBuyerId();
  if (!userId) redirect(loginPath(`/support/${ticketId}`));
  if (!(await checkRateLimit(RATE_LIMITS.messageReply, `support:${userId}`)).ok) {
    return { error: t("errors.rateLimited") };
  }
  try {
    await replyToBuyerSupportTicket({ userId, ticketId, body: String(formData.get("body") ?? "") });
  } catch (error) {
    if (error instanceof SupportRefusal) return { error: error.message };
    log.error("support reply failed", error, { path: "/support" });
    return { error: t("errors.failed") };
  }
  revalidatePath(`/support/${ticketId}`);
  revalidatePath("/support");
  return { ok: true, message: t("messages.sent") };
}
