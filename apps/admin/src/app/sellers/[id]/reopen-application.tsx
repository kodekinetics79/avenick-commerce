"use client";

import { useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Eyebrow, Field, FieldWell, Surface, Textarea } from "@avenick/ui";
import { DecisionNotice } from "@/app/approvals/decision-notice";

/** Puts a rejected application back in the queue; approval then takes the normal path. */
export function ReopenApplication({ sellerId }: { sellerId: string }) {
  const t = useTranslations("adminReview.reopen");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const reasonId = useId();

  async function submit() {
    // Said on the field, which takes focus, not in the refusal notice above.
    if (!reason.trim()) { setMissing(true); setError(null); field.current?.focus(); return; }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/sellers/${sellerId}/reopen`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.success) { window.location.reload(); return; }
      // The route words its refusals in English, so only its code is used here.
      setError(t(body?.code === "NOT_REJECTED" ? "noLongerRejected" : "notRecorded"));
    } catch {
      setError(t("notRecorded"));
    }
    setBusy(false);
  }

  return (
    <Surface rung={1} className="space-y-3 p-4">
      <div>
        <Eyebrow>{t("eyebrow")}</Eyebrow>
        <h2 className="u-h3 text-ink-1">{t("title")}</h2>
        <p className="u-ui max-w-desc text-ink-2">{t("body")}</p>
      </div>
      {error && <DecisionNotice message={error} />}
      <FieldWell as="form" className="p-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <Field label={t("reasonLabel")} htmlFor={reasonId} hint={t("reasonHint")} error={missing ? t("reasonRequired") : null} required>
          {(a11y) => (
            <Textarea {...a11y} ref={field} rows={2} maxLength={2000} value={reason} onChange={(event) => { setReason(event.target.value); setMissing(false); }} disabled={busy} />
          )}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" variant="secondary" size="sm" loading={busy} disabled={busy}>{t("submit")}</Button>
        </div>
      </FieldWell>
    </Surface>
  );
}
