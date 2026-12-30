import { INVITE_ACCEPT_PAGE_PATH, INVITE_TTL_SECONDS, mintInviteToken } from "@avenick/auth/invite-token";
import { emailSender, platformName, portalOrigin } from "@avenick/utils/portal-config";

export interface StaffInvitationConfiguration {
  apiKey: string;
  from: string;
  /** The invitation is accepted on the customer portal, which owns that page. */
  customerOrigin: string;
}

export function resolveStaffInvitationConfiguration(): StaffInvitationConfiguration | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = emailSender();
  const customerOrigin = portalOrigin("customer");
  if (!apiKey || !from || !customerOrigin) return null;
  return { apiKey, from, customerOrigin };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  })[character]!);
}

/**
 * Mail the password-setting link to the invited person, and to nobody else: the
 * link is a credential, so it is never returned to the owner who asked for it.
 * Throws unless the provider accepted the message.
 */
export async function sendStaffInvitation(input: {
  configuration: StaffInvitationConfiguration;
  userId: string;
  to: string;
  firstName: string;
  businessName: string;
  locale: "ar" | "en";
}): Promise<void> {
  const token = mintInviteToken({ uid: input.userId, passwordHash: null });
  const link = escapeHtml(`${input.configuration.customerOrigin}${INVITE_ACCEPT_PAGE_PATH}?token=${encodeURIComponent(token)}`);
  const brand = platformName();
  const ar = input.locale === "ar";
  const name = escapeHtml(input.firstName);
  const business = escapeHtml(input.businessName);
  const days = INVITE_TTL_SECONDS / 86_400;
  const subject = ar ? `دعوة للانضمام إلى فريق المورّد على ${brand}` : `You are invited to a supplier team on ${brand}`;
  const html = `
    <div dir="${ar ? "rtl" : "ltr"}" lang="${input.locale}" style="font-family:Inter,system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#18201c">
      <h1 style="font-size:22px;margin:0 0 12px">${escapeHtml(subject)}</h1>
      <p>${ar ? `مرحباً ${name}،` : `Hi ${name},`}</p>
      <p>${ar ? "تمت دعوتك للعمل ضمن فريق" : "You have been invited to work on the team of"} <strong>${business}</strong>.</p>
      <a href="${link}" style="display:inline-block;margin:20px 0;background:#057f42;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">${ar ? "اختر كلمة مرور" : "Choose a password"}</a>
      <p style="font-size:13px;color:#5f6b64">${ar ? `تنتهي صلاحية هذا الرابط أحادي الاستخدام خلال ${days} أيام.` : `This single-use link expires in ${days} days.`}</p>
      <p style="font-size:12px;color:#7a857f">${ar ? "إذا لم تكن تتوقع هذه الدعوة، فلا تستخدم الرابط." : "If you were not expecting this invitation, do not use the link."}</p>
    </div>`;

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${input.configuration.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: input.configuration.from, to: [input.to], subject, html }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("The email provider refused the staff invitation");
}
