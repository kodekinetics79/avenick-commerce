"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AlertTriangle, LayoutDashboard, RefreshCw } from "lucide-react";
import { Button, Dateline, Divider, EmptyState, Eyebrow } from "@avenick/ui";

/**
 * Route-segment error boundary for Seller Central. Keeps an uncaught render
 * error from becoming a white screen while a supplier is working.
 *
 * The old version led with a 56px amber→orange gradient tile carrying
 * `shadow-elevated`, and put the digest — the one thing a supplier can actually
 * give the platform to find what happened — in 11px grey at 70% opacity below
 * the fold of the block. The digest is now a first-class line in the provenance
 * voice, in mono, which is exactly what mono is reserved for.
 *
 * Two actions rather than one, because the recovery and the exit are different
 * intentions: "try again" re-renders the segment, "dashboard" leaves it. The
 * certificate's contract is one action, so the retry — the primary one — is the
 * certificate's, and the way out sits beneath it.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("sellerRelations.routeError");
  useEffect(() => {
    console.error("[seller] route error", { message: error.message, digest: error.digest });
  }, [error]);

  return (
    <div data-error-boundary="" className="mx-auto w-full max-w-3xl px-4 py-16">
      <Divider drawn on className="w-12" />
      <Eyebrow className="mt-4">{t("eyebrow")}</Eyebrow>

      <EmptyState
        className="mt-4"
        variant="certificate"
        glyph={<AlertTriangle />}
        eyebrow={t("title")}
        headline={t("headline")}
        // No claim about what did or did not happen to the seller's data: this
        // boundary catches a RENDER failure and knows nothing about the request
        // behind it, so saying "nothing was saved" would be a guess presented as
        // a fact.
        body={t("body")}
        action={
          <Button variant="primary" size="sm" onClick={reset}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> {t("retry")}
          </Button>
        }
      />

      <div className="mt-4 flex flex-wrap items-center gap-4">
        <Button variant="secondary" size="sm" asChild>
          <Link href="/">
            <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" /> {t("home")}
          </Link>
        </Button>
        {/* The reference the platform can search on. Mono, because it is an
            identifier — the one category of string mono exists for. */}
        {error.digest && (
          <Dateline className="min-w-0">
            {t("reference")} <span className="u-mono text-ink-2">{error.digest}</span> —{" "}
            {t("quoteReference")}
          </Dateline>
        )}
      </div>
    </div>
  );
}
