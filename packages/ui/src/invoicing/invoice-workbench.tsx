import type * as React from "react";
import type { InvoiceView } from "@avenick/utils/invoice-view";
import { zatcaText, type ZatcaTranslator } from "@avenick/utils/zatca-text";
import { InvoiceSheet } from "../invoice-sheet";
import { PageHeader } from "../page-header";
import { StatusPill } from "../status-pill";
import { Surface } from "../surface";
import type { ActionFormProps } from "./action-form";
import { InvoiceDraftForm, type InvoiceDraft } from "./draft-form";
import { CheckField, TextField } from "./fields";

const link = "u-ui text-primary-ink underline-offset-4 hover:underline";

export type InvoiceWorkbenchDetail = {
  orderNumber: string;
  locked: boolean;
  legacy: boolean;
  holdReason: string | null;
  cancelled: boolean;
  correctionPending: boolean;
  draft: InvoiceDraft;
  documents: {
    id: string;
    number: string;
    kind: "INVOICE" | "CREDIT_NOTE";
    status: "PENDING" | "SUBMITTING" | "REPORTED" | "CLEARED" | "REJECTED";
    total: string;
    isTest: boolean;
    voided: boolean;
    errors: { code: string; message: string }[];
  }[];
  refundOwed: boolean;
  cancellationOwed: boolean;
  canCreditByHand: boolean;
  remaining: string | null;
};

export type InvoiceActions = Record<
  "checkAgain" | "retryCredit" | "send" | "updateDraft" | "issue" | "creditNote" | "correct",
  ActionFormProps["action"]
>;

/**
 * One invoice and everything its supplier may do with it, for the seller and
 * the platform alike. Each action checks on the server who is asking; what is
 * shown here only follows the invoice's state.
 */
export function InvoiceWorkbench({
  id,
  view,
  detail,
  canManage,
  platformName,
  basePath,
  xmlHref,
  t,
  Form,
  Link,
  actions,
}: {
  id: string;
  view: InvoiceView;
  detail: InvoiceWorkbenchDetail;
  canManage: boolean;
  platformName: string;
  /** The portal's invoice list, such as "/invoices". */
  basePath: string;
  xmlHref?: (documentId: string) => string;
  t: ZatcaTranslator;
  Form: React.ComponentType<ActionFormProps>;
  Link: React.ElementType<{ href: string; className?: string; children?: React.ReactNode }>;
  actions: InvoiceActions;
}) {
  const open = !detail.locked && !detail.cancelled;
  const hidden = { taxInvoiceId: id };
  const notices = [
    detail.cancelled ? t("invoice.cancelledState") : detail.locked ? t("invoice.lockedState") : t("invoice.draftState"),
    ...(detail.legacy ? [t("invoice.legacyState")] : []),
    ...(view.isTest ? [t("invoice.test")] : []),
  ];

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <PageHeader
        className="mb-0"
        eyebrow={t("invoice.eyebrow")}
        title={view.number ? t("invoice.title", { number: view.number }) : t("invoice.draftTitle", { order: detail.orderNumber })}
        actions={
          <div className="flex flex-wrap gap-4">
            <Link href={basePath} className={link}>{t("invoice.back")}</Link>
            <Link href={`${basePath}/${id}/print`} className={link}>{t("invoice.print")}</Link>
          </div>
        }
      />

      <Surface className="space-y-1 p-4" role="note">
        {notices.map((notice) => (
          <p key={notice} className="u-ui text-ink-1">{notice}</p>
        ))}
      </Surface>

      {detail.holdReason || detail.refundOwed || detail.cancellationOwed || detail.correctionPending ? (
        <Surface tone="warning" className="space-y-3 p-4">
          {detail.holdReason ? (
            <div>
              <h2 className="u-ui font-semibold text-ink-1">{t(detail.locked ? "invoice.voidedTitle" : "invoice.heldTitle")}</h2>
              <p className="u-ui text-ink-2">{zatcaText(t, detail.holdReason)}</p>
            </div>
          ) : null}
          {detail.refundOwed ? <p className="u-ui text-ink-1">{t("invoice.refundOwed")}</p> : null}
          {detail.cancellationOwed ? <p className="u-ui text-ink-1">{t("invoice.cancelledOwed")}</p> : null}
          {detail.correctionPending ? <p className="u-ui text-ink-1">{t("invoice.correctionPending")}</p> : null}
          {canManage && open && (detail.holdReason || detail.legacy) ? (
            <Form action={actions.checkAgain} hidden={hidden} submitLabel={t("invoice.checkAgain")} variant="secondary">
              <p className="u-meta text-ink-3">{t("invoice.checkAgainHint")}</p>
            </Form>
          ) : null}
          {canManage && (detail.refundOwed || detail.cancellationOwed) ? (
            <Form action={actions.retryCredit} hidden={hidden} submitLabel={t("invoice.retryCredit")} />
          ) : null}
        </Surface>
      ) : null}

      <section className="space-y-3">
        <h2 className="u-ui font-semibold text-ink-1">{t("invoice.documentsTitle")}</h2>
        {detail.documents.length === 0 ? <p className="u-ui text-ink-3">{t("invoice.noDocuments")}</p> : null}
        {detail.documents.map((document) => (
          <Surface key={document.id} className="space-y-2 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="u-mono text-meta font-medium text-ink-1">{document.number}</span>
              <span className="u-ui text-ink-2">{t(`invoice.kinds.${document.kind}`)}</span>
              <span className="u-ui text-ink-2">{document.total} SAR</span>
              {document.voided ? (
                <StatusPill tone="neutral">{t("invoice.voided")}</StatusPill>
              ) : (
                <StatusPill tone={document.status === "REPORTED" || document.status === "CLEARED" ? "success" : document.status === "REJECTED" ? "danger" : "warning"}>
                  {t(`invoice.statuses.${document.status}`)}
                </StatusPill>
              )}
              {document.isTest ? <StatusPill tone="neutral">{t("list.test")}</StatusPill> : null}
              <Link href={`${basePath}/${id}/print?document=${document.id}`} className={link}>{t("invoice.print")}</Link>
              {xmlHref && (document.status === "REPORTED" || document.status === "CLEARED") ? (
                <a href={xmlHref(document.id)} className={link}>{t("invoice.xml")}</a>
              ) : null}
            </div>
            {document.voided ? <p className="u-meta text-ink-3">{t("invoice.voidedHint")}</p> : null}
            {!document.voided && document.errors.length ? (
              <ul className="u-ui list-disc ps-5 text-danger-ink">
                {document.errors.map((error, index) => (
                  <li key={index} dir="auto">{[error.code, error.message].filter(Boolean).join(" ")}</li>
                ))}
              </ul>
            ) : null}
            {canManage && (document.status === "PENDING" || document.status === "SUBMITTING") ? (
              <Form action={actions.send} hidden={{ ...hidden, documentId: document.id }} submitLabel={t("invoice.send")} variant="secondary" />
            ) : null}
          </Surface>
        ))}
      </section>

      {canManage && open ? (
        <>
          <Surface className="space-y-4 p-5">
            <div>
              <h2 className="u-ui font-semibold text-ink-1">{t("invoice.editTitle")}</h2>
              <p className="u-meta text-ink-3">{t("invoice.editHint")}</p>
            </div>
            <InvoiceDraftForm taxInvoiceId={id} draft={detail.draft} buyer={view.buyer} t={t} Form={Form} action={actions.updateDraft} />
          </Surface>
          {detail.correctionPending ? null : (
            <Surface className="space-y-3 p-5">
              <h2 className="u-ui font-semibold text-ink-1">{t("invoice.issueTitle")}</h2>
              <p className="u-meta text-ink-3">{t("invoice.issueHint")}</p>
              <Form action={actions.issue} hidden={hidden} submitLabel={t("invoice.issue")}>
                <CheckField required>{t("invoice.confirmIssued")}</CheckField>
              </Form>
            </Surface>
          )}
        </>
      ) : null}

      {canManage && detail.locked && !detail.cancelled ? (
        <>
          <Surface className="space-y-3 p-5">
            <h2 className="u-ui font-semibold text-ink-1">{t("invoice.creditTitle")}</h2>
            {detail.canCreditByHand ? (
              <Form
                action={actions.creditNote}
                hidden={{ ...hidden, seen: String(detail.documents.length) }}
                submitLabel={t("invoice.makeCredit")}
                // Left filled, one more click would issue the same note again, and a note cannot be taken back.
                clearOnSubmit
              >
                <p className="u-meta text-ink-3">{t("invoice.creditHint", { remaining: detail.remaining ?? "" })}</p>
                <TextField name="reason" label={t("invoice.reason")} required maxLength={127} />
                <TextField name="amount" label={t("invoice.amount")} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" dir="ltr" />
                <CheckField required>{t("invoice.confirmIssued")}</CheckField>
              </Form>
            ) : (
              <p className="u-ui text-ink-2">{t("invoice.creditBlocked")}</p>
            )}
          </Surface>
          <Surface className="space-y-3 p-5">
            <h2 className="u-ui font-semibold text-ink-1">{t("invoice.correctTitle")}</h2>
            <p className="u-meta text-ink-3">{t("invoice.correctHint")}</p>
            <Form action={actions.correct} hidden={hidden} submitLabel={t("invoice.correct")} variant="danger">
              <TextField id="correct-reason" name="reason" label={t("invoice.reason")} required maxLength={127} />
              <CheckField required>{t("invoice.confirmIssued")}</CheckField>
            </Form>
          </Surface>
        </>
      ) : null}

      <section className="space-y-3">
        <h2 className="u-ui font-semibold text-ink-1">{t("invoice.preview")}</h2>
        <div className="overflow-x-auto rounded-nested border border-border">
          <InvoiceSheet invoice={view} platformName={platformName} />
        </div>
      </section>
    </div>
  );
}
