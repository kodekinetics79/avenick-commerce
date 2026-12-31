"use client";

import { useId, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, Eyebrow, Field, Surface, Textarea } from "@avenick/ui";
import { DecisionNotice } from "@/app/approvals/decision-notice";

interface Props {
  sellerId: string;
  current: { businessNameEn: string; businessNameAr: string | null };
  requested: { businessNameEn: string; businessNameAr: string | null };
}

/** A live store asked to rename itself. Buyers keep seeing the current name until this is approved. */
export function NameChangePanel({ sellerId, current, requested }: Props) {
  const t = useTranslations("adminReview");
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);

  async function decide(decision: "approve" | "reject") {
    if (decision === "reject" && !reason.trim()) {
      setFieldError(t("sellerDetail.errors.reasonRequired"));
      return;
    }
    setFieldError(null);
    setRefusal(null);
    setBusy(decision);
    try {
      // The names shown here travel with the decision, so a newer request is never decided unseen.
      const res = await fetch(`/api/admin/sellers/${sellerId}/name-change`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, ...requested, ...(decision === "reject" ? { reason: reason.trim() } : {}) }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.success) {
        window.location.reload();
        return;
      }
      setRefusal(typeof body?.error === "string" ? body.error : t("notice.notRecorded"));
    } catch {
      setRefusal(t("notice.notRecorded"));
    }
    setBusy(null);
  }

  const names = (value: Props["current"]) => (
    <>
      <p className="u-ui text-ink-1" dir="ltr">{value.businessNameEn}</p>
      {value.businessNameAr && <p className="u-ui text-ink-2" dir="rtl">{value.businessNameAr}</p>}
    </>
  );

  return (
    <Surface as="section" rung={2} tone="warning" className="space-y-3 p-4" aria-labelledby={`${reasonId}-title`}>
      <h2 id={`${reasonId}-title`} className="u-h3 text-ink-1">{t("sellerDetail.nameChange.title")}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Eyebrow>{t("sellerDetail.nameChange.current")}</Eyebrow>
          {names(current)}
        </div>
        <div>
          <Eyebrow>{t("sellerDetail.nameChange.requested")}</Eyebrow>
          {names(requested)}
        </div>
      </div>
      {refusal && <DecisionNotice message={refusal} />}
      <Field
        label={t("sellerDetail.nameChange.reasonLabel")}
        htmlFor={reasonId}
        error={fieldError ?? undefined}
        hint={t("sellerDetail.nameChange.reasonHint")}
      >
        <Textarea
          id={reasonId}
          rows={2}
          maxLength={2000}
          value={reason}
          aria-invalid={fieldError ? true : undefined}
          onChange={(event) => setReason(event.target.value)}
          disabled={busy !== null}
        />
      </Field>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => void decide("reject")} loading={busy === "reject"} disabled={busy !== null}>
          <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> {t("sellerDetail.nameChange.reject")}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => void decide("approve")} loading={busy === "approve"} disabled={busy !== null}>
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> {t("sellerDetail.nameChange.approve")}
        </Button>
      </div>
    </Surface>
  );
}
