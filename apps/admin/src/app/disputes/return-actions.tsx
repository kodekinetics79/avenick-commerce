"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { CheckCircle, XCircle, Banknote } from "lucide-react";
import { Button, Input, Surface, Textarea } from "@avenick/ui";
import { formatCurrency, type SupportedCurrency } from "@avenick/utils";
import { DecisionNoticeInline } from "@/app/approvals/decision-notice";

interface Props {
  returnId: string;
  returnNumber: string;
  status: string;
  /** The most a refund may be, already resolved by the caller. */
  orderTotal: number;
  /** The order's own currency, so the amount field is never an unlabelled number. */
  currency: string;
  /** The seller said, on receiving the goods, that they can be sold again. */
  resaleable: boolean;
  /** The return names the lines and quantities coming back. */
  itemised: boolean;
}

type Mode = "approve" | "reject" | "refund";

/** The return number set in the mono face inside a translated sentence. */
const mono = (chunks: ReactNode) => <span className="u-mono">{chunks}</span>;

/**
 * Approve, reject or record a refund against a return request.
 *
 * Round one drove all three through `window.prompt` — including the refund,
 * where an operator typed a MONEY AMOUNT and a bank reference into two
 * consecutive native dialogs. A native prompt cannot show the currency, cannot
 * show the maximum, cannot show which return is being refunded, cannot be
 * validated as you type, cannot be recovered from if the second dialog is
 * cancelled after the first was filled, and is unstyleable and unlocalisable.
 * On a financial action that is not a shortcut, it is a hazard.
 *
 * So each decision opens an inline, recessed panel on the row: it names the
 * return, states the consequence, shows the ceiling on the refund, and keeps
 * both fields on screen together. PRESENTATION ONLY — the same PATCH, the same
 * body, the same guards, the same response handling. The server re-validates
 * every one of these; nothing here is the authority on any of it.
 */
export function ReturnActions({ returnId, returnNumber, status, orderTotal, currency, resaleable, itemised }: Props) {
  const router = useRouter();
  const t = useTranslations("adminCommerce.returns.actions");
  const locale = useLocale() as "ar" | "en";
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [resolution, setResolution] = useState("");
  const [amount, setAmount] = useState(orderTotal.toFixed(2));
  const [reference, setReference] = useState("");
  // A refusal about what was TYPED belongs on the field. A refusal from the
  // platform belongs in the compare-and-swap notice, because when that one
  // appears nothing was written.
  const [fieldError, setFieldError] = useState<{ on: "amount" | "reference" | "resolution"; message: string } | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  function close() {
    setMode(null);
    setFieldError(null);
    setRefusal(null);
  }

  async function transition(
    nextStatus: string,
    opts?: { resolution?: string; refundAmount?: number; refundReference?: string },
  ) {
    setPending(true);
    setRefusal(null);
    try {
      const res = await fetch(`/api/admin/returns/${returnId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus, ...opts }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setRefusal(json.error ?? t("updateFailed"));
        return;
      }
      close();
      router.refresh();
    } catch {
      setRefusal(t("unreachable"));
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setFieldError(null);
    if (mode === "approve") {
      void transition("APPROVED", { resolution: resolution.trim() || undefined });
      return;
    }
    if (mode === "reject") {
      const trimmed = resolution.trim();
      if (!trimmed) {
        setFieldError({ on: "resolution", message: t("reasonRequired") });
        return;
      }
      void transition("REJECTED", { resolution: trimmed });
      return;
    }
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setFieldError({ on: "amount", message: t("amountPositive") });
      return;
    }
    if (value > orderTotal) {
      setFieldError({ on: "amount", message: t("amountCeiling", { amount: formatCurrency(orderTotal, currency as SupportedCurrency, locale) }) });
      return;
    }
    if (reference.trim().length < 3) {
      setFieldError({ on: "reference", message: t("referenceRequired") });
      return;
    }
    void transition("REFUNDED", { refundAmount: value, refundReference: reference.trim() });
  }

  if (mode) {
    const panelLabel = mode === "approve" ? t("approveLabel", { number: returnNumber })
      : mode === "reject" ? t("rejectLabel", { number: returnNumber })
      : t("refundLabel", { number: returnNumber });
    return (
      <div className="flex flex-col items-end gap-2">
        <Surface rung={1} as="form" onSubmit={submit} aria-label={panelLabel} className="w-full max-w-sm space-y-2 p-3 text-start">
          {mode === "refund" ? (
            <>
              {/* The warning is stated ONCE, at the top of the panel, in body ink
                  rather than as fine print: recording a refund the bank has not
                  actually issued is the one mistake this control can cause. */}
              <p className="u-meta text-ink-1">{t.rich("refundWarning", { n: mono, number: returnNumber })}</p>
              {status === "APPROVED" && <p className="u-meta text-warning-ink">{t("notReceived")}</p>}
              {status === "RECEIVED" && (
                <p className="u-meta text-warning-ink">
                  {t(!resaleable ? "willNotRestock" : itemised ? "willRestock" : "willRestockUnitemised")}
                </p>
              )}
              <Input
                autoFocus
                label={t("amountLabel", { currency })}
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                disabled={pending}
                hint={t("amountHint", { amount: formatCurrency(orderTotal, currency as SupportedCurrency, locale) })}
                error={fieldError?.on === "amount" ? fieldError.message : undefined}
              />
              <Input
                label={t("referenceLabel")}
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                placeholder={t("referencePlaceholder")}
                disabled={pending}
                error={fieldError?.on === "reference" ? fieldError.message : undefined}
              />
            </>
          ) : (
            <>
              <p className="u-meta text-ink-1">
                {mode === "approve"
                  ? t.rich("approveQuestion", { n: mono, number: returnNumber })
                  : t.rich("rejectQuestion", { n: mono, number: returnNumber })}
              </p>
              <div>
                <label htmlFor={`resolution-${returnId}`} className="u-ui mb-1.5 block font-medium text-ink-1">
                  {mode === "approve" ? t("noteLabel") : t("reasonLabel")}
                </label>
                <Textarea
                  id={`resolution-${returnId}`}
                  autoFocus
                  value={resolution}
                  onChange={(event) => setResolution(event.target.value)}
                  maxLength={1000}
                  disabled={pending}
                  aria-describedby={fieldError?.on === "resolution" ? `resolution-${returnId}-msg` : undefined}
                  aria-invalid={fieldError?.on === "resolution" ? true : undefined}
                  className="min-h-[72px]"
                />
                {fieldError?.on === "resolution" && (
                  <p id={`resolution-${returnId}-msg`} className="u-meta mt-1 text-danger-ink">
                    {fieldError.message}
                  </p>
                )}
              </div>
            </>
          )}
          <div className="flex items-center justify-end gap-1.5">
            <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={close}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant={mode === "reject" ? "danger" : "secondary"} size="xs" loading={pending}>
              {mode === "approve" ? t("confirmApproval") : mode === "reject" ? t("confirmRejection") : t("confirmRefund")}
            </Button>
          </div>
        </Surface>
        {refusal && <DecisionNoticeInline message={refusal} className="w-full max-w-sm" />}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {status === "REQUESTED" && (
          <>
            <Button type="button" variant="secondary" size="xs" className="text-success-ink" onClick={() => setMode("approve")}>
              <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> {t("approve")}
              <span className="sr-only"> {t("forReturnShort", { number: returnNumber })}</span>
            </Button>
            <Button type="button" variant="ghost" size="xs" className="hover:text-danger-ink" onClick={() => setMode("reject")}>
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> {t("reject")}
              <span className="sr-only"> {t("forReturnShort", { number: returnNumber })}</span>
            </Button>
          </>
        )}
        {(status === "APPROVED" || status === "RECEIVED") && (
          <Button type="button" variant="secondary" size="xs" onClick={() => setMode("refund")}>
            <Banknote className="h-3.5 w-3.5" aria-hidden="true" /> {t("recordRefund")}
            <span className="sr-only"> {t("forReturnRefund", { number: returnNumber })}</span>
          </Button>
        )}
        {(status === "REJECTED" || status === "REFUNDED" || status === "IN_TRANSIT") && (
          // Not an em dash. A closed return has no decision left to take, and
          // saying so is a fact; a dash is a shrug that reads as a bug.
          <span className="u-meta text-ink-3">
            {status === "IN_TRANSIT" ? t("awaitingGoods") : t("settled")}
          </span>
        )}
      </div>
      {refusal && <DecisionNoticeInline message={refusal} className="w-full max-w-sm" />}
    </div>
  );
}
