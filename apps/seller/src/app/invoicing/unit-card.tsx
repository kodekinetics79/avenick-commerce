import type { OnboardingState } from "@avenick/database";
import { Input, StatusPill, Surface } from "@avenick/ui";
import { ActionForm } from "@/components/invoicing/action-form";
import { CheckField } from "@/components/invoicing/fields";
import { zatcaCheckText, zatcaText, type ZatcaTranslator } from "@/lib/zatca-text";
import { connectUnitAction, disconnectUnitAction, resumeUnitAction } from "./actions";

export type Environment = "SANDBOX" | "SIMULATION" | "PRODUCTION";

/** One signing unit: where it stands, why it stopped, and what its owner can do next. */
export function UnitCard({
  environment,
  state,
  isOwner,
  canConnect,
  expires,
  t,
}: {
  environment: Environment;
  state: OnboardingState;
  isOwner: boolean;
  canConnect: boolean;
  expires: string | null;
  t: ZatcaTranslator;
}) {
  const key = environment.toLowerCase();
  const { status, unit, renewal, checks } = state;
  const active = status === "ACTIVE" || status === "RENEWAL_DUE";
  const stopped = status === "COMPLIANCE_ISSUED" || status === "COMPLIANCE_PASSED" || status === "SUSPENDED";
  const hidden = { environment };

  return (
    <Surface className="space-y-3 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="u-ui font-semibold text-ink-1">{t(`unit.${key}`)}</h3>
        <StatusPill tone={status === "ACTIVE" ? "success" : status === "SUSPENDED" ? "danger" : status === "NOT_STARTED" ? "neutral" : "warning"}>
          {t(`unit.status${status}`)}
        </StatusPill>
      </div>
      <p className="u-meta text-ink-3">{t(`unit.${key}Hint`)}</p>
      {expires ? <p className="u-meta text-ink-2">{t("unit.certificateExpires", { date: expires })}</p> : null}
      {unit?.lastError ? (
        <div>
          <p className="u-ui font-medium text-ink-1">{t("unit.lastError")}</p>
          <p className="u-ui text-danger-ink" dir="auto">{zatcaText(t, unit.lastError)}</p>
        </div>
      ) : null}
      {checks.length ? (
        <div>
          <p className="u-ui font-medium text-ink-1">{t("unit.checks")}</p>
          <ul className="u-meta list-disc ps-5 text-ink-2">
            {checks.map((check, index) => (
              <li key={index} dir="auto">{[check.code, zatcaCheckText(t, check.message)].filter(Boolean).join(" ")}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {renewal ? (
        <Surface tone="warning" className="space-y-2 p-3">
          <p className="u-ui font-medium text-ink-1">{t("unit.renewalTitle")}</p>
          {renewal.unsent ? <p className="u-ui text-ink-2">{t("unit.renewalUnsent", { count: renewal.unsent })}</p> : null}
          <p className="u-ui text-ink-2">{t("unit.renewalStopped")}</p>
          {isOwner ? <ActionForm action={resumeUnitAction} hidden={hidden} submitLabel={t("unit.resume")} /> : null}
        </Surface>
      ) : stopped && isOwner ? (
        <ActionForm action={resumeUnitAction} hidden={hidden} submitLabel={t("unit.resume")} />
      ) : null}

      {isOwner && canConnect ? (
        <ActionForm action={connectUnitAction} hidden={hidden} submitLabel={t("unit.connect")} variant="secondary" clearOnSubmit>
          <p className="u-ui font-medium text-ink-1">{t(active ? "unit.replaceTitle" : "unit.connectTitle")}</p>
          <div className="max-w-xs">
            <Input
              id={`otp-${key}`}
              name="otp"
              label={t("unit.otp")}
              hint={t("unit.otpHint")}
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              dir="ltr"
            />
          </div>
          {active ? (
            <>
              <p className="u-ui text-warning-ink">{t("unit.replaceWarning")}</p>
              <CheckField name="replaceActive" required>{t("unit.replaceConfirm")}</CheckField>
            </>
          ) : null}
        </ActionForm>
      ) : null}

      {isOwner && unit && status !== "REVOKED" ? (
        <details>
          <summary className="u-ui cursor-pointer text-ink-2">{t("unit.disconnectTitle")}</summary>
          <ActionForm action={disconnectUnitAction} hidden={hidden} submitLabel={t("unit.disconnect")} variant="danger" className="mt-2 space-y-2">
            <p className="u-meta text-ink-3">{t("unit.disconnectHint")}</p>
            <CheckField required>{t("unit.disconnectConfirm")}</CheckField>
          </ActionForm>
        </details>
      ) : null}
    </Surface>
  );
}
