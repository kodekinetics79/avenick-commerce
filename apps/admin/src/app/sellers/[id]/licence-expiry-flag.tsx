import { useLocale, useTranslations } from "next-intl";
import { formatCalendarDate } from "@avenick/utils";

/** A trade licence's expiry date, or a warning when a live one has none and therefore counts for nothing. */
export function LicenceExpiryFlag({ doc }: { doc: Record<string, unknown> }) {
  const t = useTranslations("adminReview.licenceExpiry");
  const locale = useLocale();
  if (doc.type !== "TRADE_LICENSE") return null;
  if (doc.expiryDate) {
    return <p className="u-meta mt-1 text-ink-3">{t("expires", { date: formatCalendarDate(doc.expiryDate as Date | string, locale) })}</p>;
  }
  if (doc.status !== "APPROVED" && doc.status !== "PENDING_REVIEW") return null;
  return <p className="u-meta mt-1 text-warning-ink">{t(doc.status === "APPROVED" ? "missingApproved" : "missingPending")}</p>;
}
