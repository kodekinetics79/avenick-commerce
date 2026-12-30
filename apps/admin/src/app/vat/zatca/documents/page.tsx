import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { countUnsentSimplified, listOrdersAwaitingInvoice, listZatcaDocuments } from "@avenick/database";
import { EmptyState, LedgerTable, Num, PageHeader, StatusPill, Surface } from "@avenick/ui";
import type { ZatcaTranslator } from "@avenick/utils/zatca-text";
import { FilterTabs, Pager } from "@/components/console/chrome";
import { AdminLayout } from "@/components/layout/admin-layout";
import { requireAdminSession } from "@/lib/auth";
import { normalizeSearchParams } from "@/lib/query-params";
import { ActionForm } from "../action-form";
import { retryDocumentAction } from "../actions";
import { ZatcaNav } from "../nav";

export async function generateMetadata() {
  const t = await getTranslations("adminZatca");
  return { title: t("documents.metaTitle") };
}
export const dynamic = "force-dynamic";

type Row = Awaited<ReturnType<typeof listZatcaDocuments>>["rows"][number];

/** The hours at which an unsent simplified document is raised; it must be sent within 24 (spec 6.4). */
const LATE_HOURS = [24, 20, 12, 2] as const;
const LATE_LABEL = { 24: "documents.over24", 20: "documents.over20", 12: "documents.over12", 2: "documents.over2" } as const;

const waiting = (row: Row) => !row.voided && (row.status === "PENDING" || row.status === "SUBMITTING");

function lateHours(row: Row, now: number) {
  if (row.profile !== "SIMPLIFIED" || row.isTest || !waiting(row)) return undefined;
  const age = (now - row.issuedAt.getTime()) / 3_600_000;
  return LATE_HOURS.find((hours) => age >= hours);
}

/** Every supplier's signed documents, and where each stands with the authority. */
export default async function ZatcaDocumentsPage(props: { searchParams: Promise<{ view?: string; page?: string }> }) {
  await requireAdminSession();
  const searchParams = normalizeSearchParams(await props.searchParams);
  const view = searchParams.view === "all" ? "all" : "open";
  const page = Math.max(1, parseInt(searchParams.page ?? "1", 10) || 1);
  const limit = 25;
  const t = (await getTranslations("adminZatca")) as unknown as ZatcaTranslator;
  const locale = await getLocale();
  const [{ rows, total }, unsent, awaiting] = await Promise.all([
    listZatcaDocuments({ view, page, limit }),
    countUnsentSimplified(),
    listOrdersAwaitingInvoice(50),
  ]);

  const now = Date.now();
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" });
  const name = (names: { nameEn: string | null; nameAr: string | null } | null) =>
    names ? (locale === "ar" ? (names.nameAr ?? names.nameEn) : (names.nameEn ?? names.nameAr)) : null;
  const list = new Intl.ListFormat(locale);
  const href = (next: { view: string; page?: number }) =>
    `/vat/zatca/documents?view=${next.view}${next.page ? `&page=${next.page}` : ""}`;

  return (
    <AdminLayout>
      <div className="space-y-block">
        <PageHeader
          linkComponent={Link}
          breadcrumbs={[{ label: t("nav.label"), href: "/vat/zatca" }, { label: t("documents.title") }]}
          eyebrow={t("platform.eyebrow")}
          title={t("documents.title")}
          description={t("documents.description")}
        />
        <ZatcaNav current="documents" />

        <Surface tone={unsent.over2 ? "warning" : undefined} className="p-4" role="status">
          <p className="u-ui text-ink-1">{unsent.over2 ? t("documents.lateSummary", unsent) : t("documents.lateNone")}</p>
        </Surface>

        {/* A paid order whose invoice could not be drafted has no document to appear in the table below. */}
        {awaiting.total ? (
          <Surface tone="warning" className="space-y-2 p-4">
            <p className="u-ui text-ink-1">{t("documents.awaitingInvoice", { count: awaiting.total })}</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {awaiting.rows.map((order) => (
                <li key={order.orderId}>
                  <Link href={`/orders/${order.orderId}`} className="u-mono text-meta text-primary-ink underline-offset-4 hover:underline">
                    {order.orderNumber}
                  </Link>
                </li>
              ))}
            </ul>
          </Surface>
        ) : null}

        <FilterTabs
          label={t("documents.status")}
          tabs={(["open", "all"] as const).map((value) => ({ href: href({ view: value }), label: t(`documents.${value}`), active: view === value }))}
        />

        <LedgerTable
          rows={rows}
          getRowKey={(row) => row.id}
          stickyHead
          columns={[
            {
              key: "number",
              label: t("documents.number"),
              render: (row) => (
                <div>
                  <span className="u-mono text-meta font-medium text-ink-1">{row.number}</span>
                  <span className="u-mono u-meta block text-ink-3">{row.orderNumber}</span>
                </div>
              ),
            },
            {
              key: "supplier",
              label: t("documents.supplier"),
              render: (row) => (
                <div>
                  <span className="text-ink-1">
                    {name(row.supplier) ?? t(row.supplierKey.startsWith("PLATFORM") ? "documents.platform" : "documents.unknownSupplier")}
                  </span>
                  {row.onBehalfOf.length ? (
                    <span className="u-meta block text-ink-3">
                      {t("documents.onBehalfOf", {
                        name: list.format(row.onBehalfOf.map((seller) => (locale === "ar" ? seller.businessNameAr : null) ?? seller.businessNameEn)),
                      })}
                    </span>
                  ) : null}
                </div>
              ),
            },
            {
              key: "type",
              label: t("documents.type"),
              render: (row) => (
                <div>
                  <span className="text-ink-1">
                    {t(row.typeCode === "381" ? "documents.credit381" : row.typeCode === "383" ? "documents.debit383" : "documents.invoice388")}
                  </span>
                  <span className="u-meta block text-ink-3">{t(row.profile === "STANDARD" ? "documents.standard" : "documents.simplified")}</span>
                </div>
              ),
            },
            {
              key: "status",
              label: t("documents.status"),
              render: (row) => {
                const late = lateHours(row, now);
                return (
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {row.voided ? (
                        <StatusPill tone="neutral">{t("invoice.voided")}</StatusPill>
                      ) : (
                        <StatusPill tone={row.status === "REPORTED" || row.status === "CLEARED" ? "success" : row.status === "REJECTED" ? "danger" : "warning"}>
                          {t(`invoice.statuses.${row.status}`)}
                        </StatusPill>
                      )}
                      {row.isTest ? <StatusPill tone="neutral">{t("list.test")}</StatusPill> : null}
                      {late ? <StatusPill tone={late === 2 ? "warning" : "danger"}>{t(LATE_LABEL[late])}</StatusPill> : null}
                    </div>
                    {!row.voided && row.errors.length ? (
                      <ul className="u-meta list-disc ps-5 text-danger-ink">
                        {row.errors.map((error, index) => (
                          <li key={index} dir="auto">{[error.code, error.message].filter(Boolean).join(" ")}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              },
            },
            {
              key: "issued",
              label: t("documents.issued"),
              render: (row) => <span className="whitespace-nowrap text-ink-2">{dateTime.format(row.issuedAt)}</span>,
            },
            {
              key: "attempts",
              label: t("documents.attempts"),
              hideOnMobile: true,
              render: (row) => (
                <div>
                  <span className="fig text-ink-2">{row.attempts}</span>
                  {waiting(row) && row.nextAttemptAt ? (
                    <span className="u-meta block text-ink-3">{t("documents.nextAttempt", { date: dateTime.format(row.nextAttemptAt) })}</span>
                  ) : null}
                </div>
              ),
            },
            {
              key: "total",
              label: t("documents.total"),
              numeric: true,
              render: (row) => <Num value={String(row.totalAmount)} />,
            },
            {
              key: "action",
              label: t("documents.action"),
              render: (row) => (
                <div className="space-y-2">
                  {waiting(row) ? (
                    <ActionForm action={retryDocumentAction} hidden={{ documentId: row.id }} submitLabel={t("invoice.send")} variant="secondary" />
                  ) : null}
                  {/* Only the platform's own invoices open here; a seller's is theirs to correct. */}
                  {row.supplierKey === "PLATFORM" ? (
                    <Link href={`/vat/zatca/invoices/${row.taxInvoiceId}`} className="u-ui text-primary-ink underline-offset-4 hover:underline">
                      {t("documents.openInvoice")}
                    </Link>
                  ) : null}
                </div>
              ),
            },
          ]}
          empty={<EmptyState eyebrow={t("platform.eyebrow")} headline={t(view === "open" ? "documents.empty" : "documents.emptyAll")} />}
          footer={
            <Pager
              page={page}
              totalPages={Math.max(1, Math.ceil(total / limit))}
              hrefFor={(target) => href({ view, page: target })}
              summary={t("documents.footer", { count: total })}
            />
          }
        />
      </div>
    </AdminLayout>
  );
}
