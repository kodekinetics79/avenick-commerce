import { useTranslations } from "next-intl";

/** A trade licence's expiry date, or a warning when a live one has none and therefore counts for nothing. */
export function LicenceExpiryFlag({ doc }: { doc: Record<string, unknown> }) {
  const t = useTranslations("adminReview.licenceExpiry");
  if (doc.type !== "TRADE_LICENSE") return null;
  if (doc.expiryDate) {
    return <p className="u-meta mt-1 text-ink-3">{t("expires", { date: String(doc.expiryDate).slice(0, 10) })}</p>;
  }
  if (doc.status !== "APPROVED" && doc.status !== "PENDING_REVIEW") return null;
  return <p className="u-meta mt-1 text-warning-ink">{t(doc.status === "APPROVED" ? "missingApproved" : "missingPending")}</p>;
}
