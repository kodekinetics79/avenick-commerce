"use client";

import * as React from "react";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button, Input } from "@avenick/ui";
import { adjustSellerStockAction, type SellerStockActionState } from "./actions";

export function AdjustStock({ stockId, currentQty, reservedQty }: { stockId: string; currentQty: number; reservedQty: number }) {
  const t = useTranslations("sellerCatalog.inventory.adjust");
  const [open, setOpen] = React.useState(false);
  const [state, action, pending] = useActionState<SellerStockActionState | null, FormData>(
    adjustSellerStockAction.bind(null, stockId),
    null,
  );
  React.useEffect(() => {
    if (!state || !("saved" in state)) return;
    setOpen(false);
  }, [state]);
  const error = state && "error" in state ? t(`errors.${state.error}`) : null;
  if (!open) return <Button variant="link" size="xs" onClick={() => setOpen(true)}>{t("open")}</Button>;
  return (
    // Not `action={action}`: React resets the fields after a form action, and a
    // refused "Receive 2" would then be retried as "Set on hand".
    <form
      className="min-w-64 space-y-3 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        React.startTransition(() => action(data));
      }}
    >
      <input type="hidden" name="expectedQty" value={currentQty} />
      <div className="grid grid-cols-2 gap-2">
        <label className="u-meta flex flex-col gap-1 text-ink-2">{t("type")}
          <select name="type" className="u-focus min-h-9 rounded-nested border border-input bg-surface-1 px-2 text-ink-1" defaultValue="ADJUSTMENT">
            <option value="ADJUSTMENT">{t("setOnHand")}</option>
            <option value="IN">{t("receive")}</option>
            <option value="OUT">{t("writeOff")}</option>
          </select>
        </label>
        <Input name="quantity" type="number" min="0" max="10000000" step="1" label={t("quantity")} required />
      </div>
      <p className="u-meta text-ink-3">{t("reservedNote", { n: String(reservedQty) })}</p>
      {error && <p role="alert" className="u-meta text-danger-ink">{error}</p>}
      <Input name="reference" label={t("reference")} maxLength={100} />
      <Input name="notes" label={t("notes")} maxLength={500} />
      <div className="flex gap-2">
        <Button type="submit" variant="secondary" size="xs" disabled={pending}>{t("save")}</Button>
        <Button type="button" variant="ghost" size="xs" onClick={() => setOpen(false)}>{t("cancel")}</Button>
      </div>
    </form>
  );
}
