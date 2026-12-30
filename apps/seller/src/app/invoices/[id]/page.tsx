import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getInvoiceDetail, getInvoiceView } from "@avenick/database";
import { InvoiceSheet, PageHeader, StatusPill, Surface } from "@avenick/ui";
import { platformName } from "@avenick/utils/portal-config";
import { ActionForm } from "@/components/invoicing/action-form";
import { SellerLayout } from "@/components/layout/seller-layout";
import { requireSellerPermission } from "@/lib/auth";
import { zatcaText, type ZatcaTranslator } from "@/lib/zatca-text";
import { checkAgainAction, correctAction, creditNoteAction, issueAction, retryCreditAction, sendAction } from "../actions";
import { DraftForm } from "./draft-form";
import { CheckField, TextField } from "@/components/invoicing/fields";
import { orNotFound } from "./load";

export async function generateMetadata() {
  const t = await getTranslations("sellerInvoicing");
  return { title: t("invoice.metaTitle") };
}

const link = "u-ui text-primary-ink underline-offset-4 hover:underline";

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { seller, membership } = await requireSellerPermission("finance.view");
  const { id } = await params;
  const scope = { supplierKey: seller.id };
  const [view, detail] = await Promise.all([orNotFound(getInvoiceView(id, scope)), orNotFound(getInvoiceDetail(id, scope))]);
  const t = (await getTranslations("sellerInvoicing")) as unknown as ZatcaTranslator;

  // Shown to those who may act. Each action checks again on the server.
  const canManage = membership.permissions.includes("*") || membership.permissions.includes("settings.manage");
  const open = !detail.locked && !detail.cancelled;
  const hidden = { taxInvoiceId: id };
  const notices = [
    detail.cancelled ? t("invoice.cancelledState") : detail.locked ? t("invoice.lockedState") : t("invoice.draftState"),
    ...(detail.legacy ? [t("invoice.legacyState")] : []),
    ...(view.isTest ? [t("invoice.test")] : []),
  ];

  return (
    <SellerLayout sellerName={seller.businessNameEn} tier={seller.tier} permissions={membership.permissions}>
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <PageHeader
          className="mb-0"
          eyebrow={t("invoice.eyebrow")}
          title={view.number ? t("invoice.title", { number: view.number }) : t("invoice.draftTitle", { order: detail.orderNumber })}
          actions={
            <div className="flex flex-wrap gap-4">
              <Link href="/invoices" className={link}>{t("invoice.back")}</Link>
              <Link href={`/invoices/${id}/print`} className={link}>{t("invoice.print")}</Link>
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
              <ActionForm action={checkAgainAction} hidden={hidden} submitLabel={t("invoice.checkAgain")} variant="secondary">
                <p className="u-meta text-ink-3">{t("invoice.checkAgainHint")}</p>
              </ActionForm>
            ) : null}
            {canManage && (detail.refundOwed || detail.cancellationOwed) ? (
              <ActionForm action={retryCreditAction} hidden={hidden} submitLabel={t("invoice.retryCredit")} />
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
                <Link href={`/invoices/${id}/print?document=${document.id}`} className={link}>{t("invoice.print")}</Link>
                {document.status === "REPORTED" || document.status === "CLEARED" ? (
                  <a href={`/api/invoices/${id}/xml?document=${document.id}`} className={link}>{t("invoice.xml")}</a>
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
                <ActionForm action={sendAction} hidden={{ ...hidden, documentId: document.id }} submitLabel={t("invoice.send")} variant="secondary" />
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
              <DraftForm taxInvoiceId={id} draft={detail.draft} buyer={view.buyer} t={t} />
            </Surface>
            {detail.correctionPending ? null : (
              <Surface className="space-y-3 p-5">
                <h2 className="u-ui font-semibold text-ink-1">{t("invoice.issueTitle")}</h2>
                <p className="u-meta text-ink-3">{t("invoice.issueHint")}</p>
                <ActionForm action={issueAction} hidden={hidden} submitLabel={t("invoice.issue")}>
                  <CheckField required>{t("invoice.confirmIssued")}</CheckField>
                </ActionForm>
              </Surface>
            )}
          </>
        ) : null}

        {canManage && detail.locked && !detail.cancelled ? (
          <>
            <Surface className="space-y-3 p-5">
              <h2 className="u-ui font-semibold text-ink-1">{t("invoice.creditTitle")}</h2>
              {detail.canCreditByHand ? (
                <ActionForm
                  action={creditNoteAction}
                  hidden={{ ...hidden, seen: String(detail.documents.length) }}
                  submitLabel={t("invoice.makeCredit")}
                  // Left filled, one more click would issue the same note again, and a note cannot be taken back.
                  clearOnSubmit
                >
                  <p className="u-meta text-ink-3">{t("invoice.creditHint", { remaining: detail.remaining ?? "" })}</p>
                  <TextField name="reason" label={t("invoice.reason")} required maxLength={127} />
                  <TextField name="amount" label={t("invoice.amount")} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" dir="ltr" />
                  <CheckField required>{t("invoice.confirmIssued")}</CheckField>
                </ActionForm>
              ) : (
                <p className="u-ui text-ink-2">{t("invoice.creditBlocked")}</p>
              )}
            </Surface>
            <Surface className="space-y-3 p-5">
              <h2 className="u-ui font-semibold text-ink-1">{t("invoice.correctTitle")}</h2>
              <p className="u-meta text-ink-3">{t("invoice.correctHint")}</p>
              <ActionForm action={correctAction} hidden={hidden} submitLabel={t("invoice.correct")} variant="danger">
                <TextField id="correct-reason" name="reason" label={t("invoice.reason")} required maxLength={127} />
                <CheckField required>{t("invoice.confirmIssued")}</CheckField>
              </ActionForm>
            </Surface>
          </>
        ) : null}

        <section className="space-y-3">
          <h2 className="u-ui font-semibold text-ink-1">{t("invoice.preview")}</h2>
          <div className="overflow-x-auto rounded-nested border border-border">
            <InvoiceSheet invoice={view} platformName={platformName()} />
          </div>
        </section>
      </div>
    </SellerLayout>
  );
}
