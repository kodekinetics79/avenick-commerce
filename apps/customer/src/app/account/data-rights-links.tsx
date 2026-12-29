import Link from "next/link";
import { Button } from "@avenick/ui";
import type { IdentityLocale } from "../auth/identity-copy";
import { accountCopy } from "./account-copy";

/** The signed-in customer's two data-subject actions. Erasure is an administrator's act. */
export function DataRightsLinks({ locale }: { locale: IdentityLocale }) {
  const t = accountCopy(locale).dataRights;
  return (
    <section aria-labelledby="data-rights-title" className="mt-block border-t border-hairline pt-stack">
      <h2 id="data-rights-title" className="u-ui font-medium text-ink-1">
        {t.title}
      </h2>
      <p className="u-meta mt-1 text-ink-2">{t.deletionNote}</p>
      <div className="mt-stack flex flex-wrap gap-2">
        {/* A plain anchor: this is a file download, and a router link would
            prefetch it and spend the export allowance. */}
        <Button variant="secondary" size="sm" asChild>
          <a href="/api/account/data-export">{t.download}</a>
        </Button>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/support">{t.requestDeletion}</Link>
        </Button>
      </div>
    </section>
  );
}
