"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Button, Surface } from "@avenick/ui";
import { backfillTaxDocumentsAction, type BackfillState } from "./actions";

export function BackfillForm() {
  const t = useTranslations("adminCommerce.vat.backfill");
  const [state, action, pending] = React.useActionState<BackfillState>(backfillTaxDocumentsAction, {});
  return (
    <Surface rung={2} className="p-4">
      <form action={action} className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="u-h3 text-ink-1">{t("title")}</h2>
          <p className="u-meta mt-1 max-w-prose text-ink-2">{t("body")}</p>
        </div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? t("pending") : t("button")}
        </Button>
      </form>
      <p role="status" className="u-meta mt-2 text-ink-1">
        {state.result ? t("done", state.result) : null}
      </p>
      {state.error && <p role="alert" className="u-meta text-danger-ink">{t("failed")}</p>}
    </Surface>
  );
}
