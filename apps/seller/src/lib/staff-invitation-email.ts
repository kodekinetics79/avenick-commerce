import { emailSender, platformName, portalOrigin } from "@avenick/utils/portal-config";
import { log } from "@avenick/observability";

const escapeHtml = (value: string) =>
  value.replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[c]!);

/**
 * Email a team invitation when the deployment has a sender. False means nothing
 * went out, and the owner shares the link themselves. The link is never logged:
 * whoever holds it can create the account.
 */
export async function sendStaffInvitationEmail(input: {
  to: string;
  token: string;
  storeName: string;
  locale: "ar" | "en";
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = emailSender();
  const origin = portalOrigin("seller");
  if (!apiKey || !from || !origin) return false;

  const url = new URL("/invite", origin);
  url.searchParams.set("token", input.token);
  const ar = input.locale === "ar";
  const brand = platformName();
  const subject = ar ? `دعوة للانضمام إلى ${input.storeName} على ${brand}` : `Join ${input.storeName} on ${brand}`;
  const html = `
    <div dir="${ar ? "rtl" : "ltr"}" lang="${input.locale}" style="font-family:Inter,system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px">
      <h1 style="font-size:20px">${escapeHtml(subject)}</h1>
      <p><a href="${escapeHtml(url.toString())}">${ar ? "قبول الدعوة" : "Accept the invitation"}</a></p>
      <p style="font-size:13px">${ar ? "الرابط يُستخدم مرة واحدة وتنتهي صلاحيته خلال 7 أيام. إذا لم تكن تتوقع هذه الدعوة فتجاهلها." : "The link works once and expires in 7 days. If you were not expecting this invitation, ignore it."}</p>
    </div>`;

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [input.to], subject, html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) log.error("staff invitation email refused", { scope: "team.email", status: response.status });
    return response.ok;
  } catch (error) {
    log.error("staff invitation email failed", { scope: "team.email", errorName: error instanceof Error ? error.name : typeof error });
    return false;
  }
}
