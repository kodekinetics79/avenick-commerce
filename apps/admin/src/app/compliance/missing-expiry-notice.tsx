import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { listApprovedLicencesMissingExpiry } from "@avenick/database";
import { Eyebrow, Surface } from "@avenick/ui";

/**
 * Licences approved before an expiry date was required. They no longer count as
 * approval evidence; the seller stays listed until an administrator acts.
 */
export async function MissingExpiryNotice() {
  const rows = await listApprovedLicencesMissingExpiry();
  if (rows.length === 0) return null;
  const t = await getTranslations("adminReview.licenceExpiry");
  const locale = await getLocale();
  return (
    <Surface rung={1} tone="warning" className="space-y-2 p-4">
      <Eyebrow>{t("queueEyebrow")}</Eyebrow>
      <h2 className="u-h3 text-ink-1">{t("queueTitle")}</h2>
      <p className="u-ui max-w-desc text-ink-2">{t("queueBody")}</p>
      <ul className="space-y-1">
        {rows.map((row) => (
          <li key={row.id}>
            <Link href={`/sellers/${row.seller.id}`} className="u-focus u-ui rounded-nested text-primary-ink hover:underline">
              {(locale === "ar" && row.seller.businessNameAr) || row.seller.businessNameEn}
            </Link>
            <span className="u-meta u-mono ms-2 text-ink-3">{row.fileName}</span>
          </li>
        ))}
      </ul>
    </Surface>
  );
}
