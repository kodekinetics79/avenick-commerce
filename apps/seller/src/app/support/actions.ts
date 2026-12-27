"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createSellerSupportTicket, replyToSellerSupportTicket } from "@avenick/database";
import { requireSellerActionPermission } from "@/lib/auth";
import { checkRateLimit, RATE_LIMITS } from "@avenick/auth/rate-limit";

function supportError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("permission")) return "Your seller role can read support but cannot write to it.";
  // Match only known product refusals. Substring matching can disclose a
  // database exception containing phrases such as "not found".
  const publicMessages = new Set([
    "The order reference is not associated with this seller",
    "Support ticket not found",
    "Closed tickets cannot receive replies",
    "Subject must be between 1 and 200 characters",
    "Description must be between 1 and 5000 characters",
    "Reply must be between 1 and 5000 characters",
    "Too many support writes. Try again later.",
  ]);
  if (publicMessages.has(message)) return message;
  return "Support could not save this request. Nothing was recorded.";
}

export async function createSupportTicketAction(formData: FormData) {
  let failure = "";
  try {
    const { seller, userId } = await requireSellerActionPermission("support.manage");
    const limit = await checkRateLimit(RATE_LIMITS.sellerSupportWrite, `${seller.id}:${userId}`);
    if (!limit.ok) throw new Error("Too many support writes. Try again later.");
    const subject = formData.get("subject");
    const description = formData.get("description");
    const category = formData.get("category");
    const priority = formData.get("priority");
    const orderRef = formData.get("orderRef");
    if (typeof subject !== "string" || typeof description !== "string") throw new Error("invalid");
    const ticket = await createSellerSupportTicket({
      sellerId: seller.id,
      actorId: userId,
      subject,
      description,
      category: typeof category === "string" ? category : "OTHER",
      priority: typeof priority === "string" ? priority : "NORMAL",
      orderRef: typeof orderRef === "string" ? orderRef : null,
    });
    revalidatePath("/support/tickets");
    redirect(`/support/tickets?ticket=${encodeURIComponent(ticket.ticketNumber)}`);
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    failure = supportError(error);
  }
  redirect(`/support/tickets?supportError=${encodeURIComponent(failure)}`);
}

export async function replySupportTicketAction(ticketId: string, formData: FormData) {
  const body = formData.get("body");
  let failure = "";
  try {
    const { seller, userId } = await requireSellerActionPermission("support.manage");
    const limit = await checkRateLimit(RATE_LIMITS.sellerSupportWrite, `${seller.id}:${userId}`);
    if (!limit.ok) throw new Error("Too many support writes. Try again later.");
    if (typeof body !== "string") throw new Error("invalid");
    await replyToSellerSupportTicket({ sellerId: seller.id, actorId: userId, ticketId, body });
    revalidatePath("/support/tickets");
    redirect("/support/tickets?supportDone=1");
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    failure = supportError(error);
  }
  redirect(`/support/tickets?supportError=${encodeURIComponent(failure)}`);
}
