"use client";

import { useActionState, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@avenick/ui";
import type { ShipmentFormState } from "./form-state";

type Action = (previous: ShipmentFormState, formData: FormData) => Promise<ShipmentFormState>;

function FormMessage({ state }: { state: ShipmentFormState }) {
  const t = useTranslations("sellerOps.shipments.create");
  if (state.error) return <p role="alert" className="u-meta mt-2 text-danger">{t(`errors.${state.error}`)}</p>;
  if (state.saved) return <p role="status" className="u-meta mt-2 text-ink-2">{t("saved")}</p>;
  return null;
}

export function ShipmentDetailsForm({ action, carrier = "", trackingNumber = "", isEdit = false, successHref, lockRecorded = false }: {
  action: Action; carrier?: string; trackingNumber?: string; isEdit?: boolean; successHref?: string;
  /** After pickup only a blank can be filled in. */
  lockRecorded?: boolean;
}) {
  const t = useTranslations("sellerOps.shipments.create");
  const [state, submit, pending] = useActionState(action, {});
  const [carrierValue, setCarrierValue] = useState(carrier);
  const [trackingValue, setTrackingValue] = useState(trackingNumber);
  useEffect(() => {
    if (state.saved && successHref) window.location.assign(successHref);
  }, [state.saved, successHref]);
  return <form action={submit} className="mt-3">
    <div className="flex flex-wrap items-end gap-3">
      <label className="u-meta flex flex-col gap-1">{t("carrier")}
        <input name="carrier" readOnly={lockRecorded && carrier !== ""} value={carrierValue} onChange={(event) => setCarrierValue(event.target.value)} maxLength={100} className="rounded border border-border bg-transparent px-3 py-2 text-ink-1" />
      </label>
      <label className="u-meta flex flex-col gap-1">{t("tracking")}
        <input name="trackingNumber" readOnly={lockRecorded && trackingNumber !== ""} value={trackingValue} onChange={(event) => setTrackingValue(event.target.value)} maxLength={100} className="rounded border border-border bg-transparent px-3 py-2 text-ink-1" />
      </label>
      <Button type="submit" variant="secondary" size="sm" disabled={pending || state.saved}>{pending || state.saved ? t("saving") : t(isEdit ? "save" : "submit")}</Button>
    </div>
    <FormMessage state={state} />
  </form>;
}

export function ShipmentAdvanceForm({ action, label, ariaLabel, detail, requireEventTime, missingPickupTime }: {
  action: Action; label: string; ariaLabel: string; detail: string; requireEventTime: boolean; missingPickupTime: boolean;
}) {
  const t = useTranslations("sellerOps.shipments.create");
  const [state, submit, pending] = useActionState(action, {});
  const [localTime, setLocalTime] = useState("");
  useEffect(() => {
    if (state.saved) window.location.assign("/shipments");
  }, [state.saved]);
  // Treat the entered wall-clock as UTC, never as an ambiguous device-local time.
  const parsed = localTime ? new Date(`${localTime}Z`) : null;
  const occurredAt = parsed && Number.isFinite(parsed.getTime()) ? parsed.toISOString() : "";
  return <form action={submit} className="shrink-0 text-end">
    {requireEventTime && <label className="u-meta mb-2 flex flex-col gap-1">{t("eventTime")}
      <input type="datetime-local" step="1" required value={localTime} onChange={(event) => setLocalTime(event.target.value)} className="rounded border border-border bg-transparent px-3 py-2 text-ink-1" />
      <span>{t("eventTimeZone")}</span>
      {missingPickupTime && <span>{t("pickupTimeUnknown")}</span>}
      <input type="hidden" name="occurredAt" value={occurredAt} />
    </label>}
    <Button type="submit" variant="secondary" size="sm" aria-label={ariaLabel} disabled={pending || state.saved}>{pending || state.saved ? t("saving") : label}</Button>
    <p className="u-meta mt-1.5 text-ink-2">{detail}</p>
    <FormMessage state={state} />
  </form>;
}
