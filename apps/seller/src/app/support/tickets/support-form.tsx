"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Button, Input } from "@avenick/ui";
import { createSupportTicketAction, replySupportTicketAction } from "@/app/support/actions";

export function SupportTicketForm() {
  const t = useTranslations("sellerOps.support");
  const [open, setOpen] = React.useState(false);
  if (!open) return <Button variant="primary" size="sm" onClick={() => setOpen(true)}>{t("create")}</Button>;
  return (
    <form action={createSupportTicketAction} className="space-y-4">
      <Input name="subject" label={t("subject")} required maxLength={200} />
      <label className="u-ui flex flex-col gap-1.5 text-ink-1">
        {t("description")}
        <textarea name="description" required maxLength={5000} rows={5} className="u-focus min-h-32 rounded-nested border border-input bg-surface-1 px-3 py-2 text-ink-1" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="u-ui flex flex-col gap-1.5 text-ink-1">{t("category")}
          <select name="category" className="u-focus min-h-10 rounded-nested border border-input bg-surface-1 px-3 text-ink-1">
            {["ORDER", "DELIVERY", "PAYMENT", "PRODUCT", "ACCOUNT", "OTHER"].map((value) => <option key={value} value={value}>{t(`categoryOptions.${value}`)}</option>)}
          </select>
        </label>
        <label className="u-ui flex flex-col gap-1.5 text-ink-1">{t("priority")}
          <select name="priority" className="u-focus min-h-10 rounded-nested border border-input bg-surface-1 px-3 text-ink-1">
            {["NORMAL", "HIGH", "URGENT", "LOW"].map((value) => <option key={value} value={value}>{t(`priorityOptions.${value}`)}</option>)}
          </select>
        </label>
      </div>
      <Input name="orderRef" label={t("orderRef")} maxLength={64} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm">{t("submit")}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>{t("cancel")}</Button>
      </div>
    </form>
  );
}

export function SupportReplyForm({ ticketId }: { ticketId: string }) {
  const t = useTranslations("sellerOps.support");
  const action = replySupportTicketAction.bind(null, ticketId);
  return (
    <form action={action} className="mt-3 flex flex-col gap-2">
      <textarea name="body" required maxLength={5000} rows={3} aria-label={t("reply")} placeholder={t("replyPlaceholder")} className="u-focus rounded-nested border border-input bg-surface-1 px-3 py-2 text-ink-1" />
      <Button type="submit" variant="secondary" size="xs" className="self-end">{t("sendReply")}</Button>
    </form>
  );
}
