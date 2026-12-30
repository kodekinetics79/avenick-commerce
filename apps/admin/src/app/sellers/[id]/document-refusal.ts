/**
 * What to show beside a document whose decision did not land. A refusal with a
 * known code is said in the reviewer's language; otherwise the route's own
 * wording, and only then the console's generic refusal.
 */
export function documentRefusalMessage(
  body: { code?: unknown; error?: unknown } | null,
  t: (key: "licenceExpiry.approvalRefused" | "notice.notRecorded") => string,
): string {
  if (body?.code === "EXPIRY_REQUIRED") return t("licenceExpiry.approvalRefused");
  return typeof body?.error === "string" ? body.error : t("notice.notRecorded");
}
