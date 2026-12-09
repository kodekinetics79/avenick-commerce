import { emailSender, platformName, portalOrigin } from "@avenick/utils/portal-config";

export interface SellerInvitationConfiguration {
  apiKey: string;
  from: string;
  customerOrigin: string;
  sellerOrigin: string;
}

export class SellerInvitationDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SellerInvitationDeliveryError";
  }
}

export function resolveSellerInvitationConfiguration(): SellerInvitationConfiguration | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = emailSender();
  const customerOrigin = portalOrigin("customer");
  const sellerOrigin = portalOrigin("seller");
  if (!apiKey || !from || !customerOrigin || !sellerOrigin) return null;
  return { apiKey, from, customerOrigin, sellerOrigin };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[character]!);
}

/**
 * Ask the configured transactional provider to accept one seller setup email.
 * A 2xx response without a message id is not treated as success: the admin UI
 * must not say "sent" without a provider receipt. The setup URL is never logged
 * or returned to the browser because it contains a password-setting credential.
 */
export async function sendSellerSetupInvitation(input: {
  configuration: SellerInvitationConfiguration;
  to: string;
  ownerName: string;
  businessName: string;
  setupUrl: string;
  locale: "ar" | "en";
}): Promise<{ providerMessageId: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const brand = platformName();
  const ownerName = escapeHtml(input.ownerName.trim());
  const businessName = escapeHtml(input.businessName.trim());
  const setupUrl = escapeHtml(input.setupUrl);
  const sellerUrl = escapeHtml(new URL("/login", input.configuration.sellerOrigin).toString());
  const ar = input.locale === "ar";
  const title = ar ? `أكمل حساب البائع في ${escapeHtml(brand)}` : `Complete your ${escapeHtml(brand)} seller account`;
  const html = `
    <div dir="${ar ? "rtl" : "ltr"}" lang="${input.locale}" style="font-family:Inter,system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#18201c">
      <h1 style="font-size:22px;margin:0 0 12px">${title}</h1>
      <p>${ar ? `مرحباً ${ownerName || "بك"}،` : `Hi ${ownerName || "there"},`}</p>
      <p>${ar ? `أنشأ مسؤول المنصة طلب بائع قيد المراجعة لشركة` : "A platform administrator created a pending seller application for"} <strong>${businessName}</strong>.</p>
      <p>${ar ? "اختر كلمة مرور، ثم سجّل الدخول إلى بوابة البائع لتحميل المستندات المطلوبة للمراجعة." : "Choose a password, then sign in to the seller portal to upload the documents required for review."}</p>
      <a href="${setupUrl}" style="display:inline-block;margin:20px 0;background:#057f42;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">${ar ? "اختر كلمة مرور" : "Choose a password"}</a>
      <p style="font-size:13px;color:#5f6b64">${ar ? "تنتهي صلاحية هذا الرابط أحادي الاستخدام خلال 30 دقيقة. لا يمكن للبائع التداول حتى تكتمل مراجعة المنصة." : "This single-use link expires in 30 minutes. The seller cannot trade until platform review is complete."}</p>
      <p style="font-size:13px;color:#5f6b64">${ar ? `بعد إعداد كلمة المرور، سجّل الدخول من <a href="${sellerUrl}">بوابة البائع</a> لإكمال مستندات الطلب.` : `After setting the password, sign in through the <a href="${sellerUrl}">seller portal</a> to complete the application documents.`}</p>
      <p style="font-size:12px;color:#7a857f">${ar ? "إذا لم تكن تتوقع هذه الدعوة، فلا تستخدم الرابط." : "If you were not expecting this invitation, do not use the link."}</p>
    </div>`;

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.configuration.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: input.configuration.from,
        to: [input.to],
        subject: ar ? `أكمل حساب البائع في ${brand}` : `Complete your ${brand} seller account`,
        html,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new SellerInvitationDeliveryError("The email provider refused the seller invitation");
    }
    const result: unknown = await response.json().catch(() => null);
    const rawId = result && typeof result === "object" && "id" in result
      ? (result as { id: unknown }).id
      : null;
    const id = typeof rawId === "string" && rawId.length <= 256 ? rawId.trim() : "";
    if (!id) {
      throw new SellerInvitationDeliveryError("The email provider returned no invitation receipt");
    }
    return { providerMessageId: id };
  } catch (error) {
    if (error instanceof SellerInvitationDeliveryError) throw error;
    throw new SellerInvitationDeliveryError("The seller invitation could not be delivered");
  } finally {
    clearTimeout(timeout);
  }
}
