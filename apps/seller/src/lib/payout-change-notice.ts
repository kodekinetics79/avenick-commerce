import { db } from "@avenick/database";
import { log } from "@avenick/observability";
import { emailSender, platformName } from "@avenick/utils/portal-config";

const HTML_ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" };
const escapeHtml = (value: string) => value.replace(/[&<>'"]/g, (character) => HTML_ENTITIES[character]!);

/**
 * Email the seller owner that the payout account changed, so a change made with
 * a stolen session is noticed before the next transfer. Carries no bank data.
 *
 * Never throws: the account is already saved, and a missing or failing mail
 * provider must not report it as unsaved.
 */
export async function sendPayoutChangeNotice(sellerId: string): Promise<void> {
  try {
    const seller = await db.sellerProfile.findUnique({
      where: { id: sellerId },
      select: { businessNameEn: true, businessNameAr: true, user: { select: { email: true, language: true } } },
    });
    if (!seller) return;
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = emailSender();
    if (!apiKey || !from) {
      log.warn("payout change notice not sent: email is not configured", { sellerId });
      return;
    }

    const ar = seller.user.language === "AR";
    const brand = platformName();
    const business = escapeHtml((ar && seller.businessNameAr) || seller.businessNameEn);
    const when = new Intl.DateTimeFormat(ar ? "ar" : "en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }).format(new Date());
    const subject = ar ? `تم تغيير الحساب البنكي لمدفوعاتك في ${brand}` : `Your ${brand} payout bank account was changed`;
    const changed = ar
      ? `تم تغيير الحساب البنكي الذي يستلم مدفوعات <strong>${business}</strong> بتاريخ ${when} (UTC).`
      : `The bank account that receives payouts for <strong>${business}</strong> was changed on ${when} (UTC).`;
    const advice = ar
      ? "إذا كنت أنت من أجرى هذا التغيير فلا داعي لأي إجراء. وإذا لم تكن أنت، فغيّر كلمة المرور فوراً وتواصل مع الدعم قبل الدفعة القادمة."
      : "If you made this change, you do not need to do anything. If you did not, change your password now and contact support before the next payout.";

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [seller.user.email],
        subject,
        html: `<div dir="${ar ? "rtl" : "ltr"}" lang="${ar ? "ar" : "en"}" style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px"><p>${changed}</p><p>${advice}</p></div>`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      log.error("payout change notice refused by the email provider", undefined, { sellerId, status: response.status });
    }
  } catch (error) {
    log.error("payout change notice failed", error, { sellerId });
  }
}
