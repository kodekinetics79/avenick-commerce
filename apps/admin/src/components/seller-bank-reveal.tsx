"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button, Eyebrow, Surface } from "@avenick/ui";
import { formatCalendarDate } from "@avenick/utils";
import { Eye, EyeOff } from "lucide-react";

type BankDetails = { iban: string; bankName: string; accountName: string; updatedAt: string };

/**
 * The seller's payout account, for the admin making the transfer. Nothing is
 * fetched until the button is pressed, because every fetch is written to the
 * audit log, and the answer lives only in this component's state.
 */
export function SellerBankReveal({ sellerId }: { sellerId: string }) {
  const t = useTranslations("adminReview.sellerDetail.bankReveal");
  const locale = useLocale();
  const [details, setDetails] = useState<BankDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const section = useRef<HTMLDivElement>(null);

  // The settlements board links here. The page renders after its data loads, so
  // the browser's own jump to the hash has already happened and missed.
  useEffect(() => {
    if (window.location.hash === "#bank-details") section.current?.scrollIntoView();
  }, []);

  async function reveal() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/sellers/${sellerId}/bank-details`, { method: "POST", cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.success) setDetails(body.data as BankDetails);
      else setError(res.status === 404 ? t("none") : t("failed"));
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div id="bank-details" ref={section}>
      <Surface rung={1} className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <Eyebrow>{t("eyebrow")}</Eyebrow>
            <h2 className="u-h3 text-ink-1">{t("title")}</h2>
            <p className="u-ui max-w-desc text-ink-2">{t("audited")}</p>
          </div>
          {details ? (
            <Button variant="ghost" onClick={() => setDetails(null)}>
              <EyeOff className="h-4 w-4" aria-hidden="true" /> {t("hide")}
            </Button>
          ) : (
            <Button variant="secondary" onClick={reveal} loading={busy} disabled={busy}>
              <Eye className="h-4 w-4" aria-hidden="true" /> {t("reveal")}
            </Button>
          )}
        </div>
        {error && <p role="alert" className="u-ui text-warning-ink">{error}</p>}
        {details && (
          <dl className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-2">
            <div>
              <dt className="u-meta text-ink-3">{t("iban")}</dt>
              <dd className="u-mono break-all text-ink-1" dir="ltr">{details.iban}</dd>
            </div>
            <div>
              <dt className="u-meta text-ink-3">{t("bankName")}</dt>
              <dd className="u-ui text-ink-1">{details.bankName}</dd>
            </div>
            <div>
              <dt className="u-meta text-ink-3">{t("accountName")}</dt>
              <dd className="u-ui text-ink-1">{details.accountName}</dd>
            </div>
            {details.updatedAt && (
              <div>
                <dt className="u-meta text-ink-3">{t("changedAt")}</dt>
                <dd className="u-ui text-ink-1">{formatCalendarDate(details.updatedAt, locale)}</dd>
              </div>
            )}
          </dl>
        )}
      </Surface>
    </div>
  );
}
