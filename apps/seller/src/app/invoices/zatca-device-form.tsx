"use client";

import * as React from "react";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button, Input } from "@avenick/ui";
import { saveZatcaDeviceAction, type DeviceActionState } from "./actions";

export function ZatcaDeviceForm({
  initial,
}: {
  initial: { deviceSerial: string; environment: "SANDBOX" | "PRODUCTION"; enabled: boolean };
}) {
  const t = useTranslations("sellerRelations.invoices");
  const [state, action, pending] = useActionState<DeviceActionState, FormData>(saveZatcaDeviceAction, {});

  return (
    <section aria-labelledby="zatca-device-title" className="space-y-4 rounded-panel bg-surface-2 p-5">
      <div>
        <h2 id="zatca-device-title" className="u-ui font-medium text-ink-1">
          {t("deviceTitle")}
        </h2>
        <p id="zatca-device-note" className="u-meta mt-1 max-w-prose text-ink-3">
          {t("deviceNote")}
        </p>
      </div>
      {/* Keyed on the saved values so a successful save re-reads them. */}
      <form
        key={`${initial.deviceSerial}|${initial.environment}|${initial.enabled}`}
        action={action}
        className="space-y-4"
        aria-describedby="zatca-device-note"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Input
            name="deviceSerial"
            label={t("deviceSerial")}
            defaultValue={initial.deviceSerial}
            required
            maxLength={128}
            autoComplete="off"
            dir="ltr"
          />
          <label className="u-ui flex flex-col gap-1.5 text-ink-2">
            {t("deviceEnvironment")}
            <select
              name="environment"
              defaultValue={initial.environment}
              className="u-focus min-h-10 rounded-nested border border-input bg-surface-1 px-3 text-ink-1"
            >
              <option value="SANDBOX">{t("deviceSandbox")}</option>
              <option value="PRODUCTION">{t("deviceProduction")}</option>
            </select>
          </label>
        </div>
        <label className="u-ui flex items-center gap-2 text-ink-2">
          <input type="checkbox" name="enabled" defaultChecked={initial.enabled} />
          {t("deviceEnabled")}
        </label>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? t("deviceSaving") : t("deviceSave")}
        </Button>
        {state.error && (
          <p role="alert" className="u-ui text-danger-ink">
            {state.error}
          </p>
        )}
        {state.ok && (
          <p role="status" className="u-ui text-success-ink">
            {t("deviceSaved")}
          </p>
        )}
      </form>
    </section>
  );
}
