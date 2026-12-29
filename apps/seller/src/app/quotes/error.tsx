"use client";

import Link from "next/link";
import React, { useEffect } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import { Button, Dateline, EmptyState } from "@avenick/ui";

/** Recovery for quote screens, including an unavailable seller API. */
export default function QuoteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations("sellerRelations.quoteErrors");
  useEffect(() => {
    // Server-rendered errors may carry sensitive details. The digest is enough
    // to correlate with server logs and is safe to show to the seller.
    console.error("[seller] quote page failed", { digest: error.digest });
  }, [error.digest]);

  return (
    <div data-error-boundary="" className="mx-auto w-full max-w-3xl px-4 py-16" role="alert">
      <EmptyState
        variant="certificate"
        glyph={<AlertTriangle />}
        headline={t("loadTitle")}
        body={t("loadBody")}
        action={<Button variant="primary" size="sm" onClick={reset}>{t("retry")}</Button>}
      />
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <Button variant="secondary" size="sm" asChild>
          <Link href="/dashboard">{t("dashboard")}</Link>
        </Button>
        {error.digest && <Dateline>{t("reference", { digest: error.digest })}</Dateline>}
      </div>
    </div>
  );
}
