import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { listPlatformInvoices } from "@avenick/database";
import { EmptyState, LedgerTable, Num, PageHeader, StatusPill } from "@avenick/ui";
import { formatCalendarDate, formatCurrency, type SupportedCurrency } from "@avenick/utils";
import { zatcaText, type ZatcaTranslator } from "@avenick/utils/zatca-text";
import { Pager } from "@/components/console/chrome";
import { AdminLayout } from "@/components/layout/admin-layout";
import { requireAdminSession } from "@/lib/auth";
import { normalizeSearchParams } from "@/lib/query-params";
import { ZatcaNav } from "../nav";

export async function generateMetadata() {
  const t = await getTranslations("adminZatca");
  return { title: t("invoices.metaTitle") };
}
export const dynamic = "force-dynamic";

/** The invoices the platform signs: its delivery charges and the sales it supplies itself. */
export default async function PlatformInvoicesPage(props: { searchParams: Promise<{ page?: string }> }) {
  await requireAdminSession();
  const searchParams = normalizeSearchParams(await props.searchParams);
  const page = Math.max(1, parseInt(searchParams.page ?? "1", 10) || 1);
  const limit = 25;
  const t = (await getTranslations("adminZatca")) as unknown as ZatcaTranslator;
  const statuses = await getTranslations("adminCommerce.vat.invoices.status");
  const locale = await getLocale();
  const { rows, total } = await listPlatformInvoices({ page, limit });
  const arabic = locale === "ar";
  const list = new Intl.ListFormat(locale);

  return (
    <AdminLayout>
      <div className="space-y-block">
        <PageHeader
          linkComponent={Link}
          breadcrumbs={[{ label: t("nav.label"), href: "/vat/zatca" }, { label: t("invoices.title") }]}
          eyebrow={t("platform.eyebrow")}
          title={t("invoices.title")}
          description={t("invoices.description")}
        />
        <ZatcaNav current="invoices" />

        <LedgerTable
          rows={rows}
          getRowKey={(row) => row.id}
          columns={[
            {
              key: "number",
              label: t("invoices.number"),
              render: (row) => <span className={`${row.invoiceNo ? "u-mono " : ""}text-meta font-medium text-ink-1`}>{row.invoiceNo ?? t("invoices.draft")}</span>,
            },
            {
              key: "order",
              label: t("invoices.order"),
              render: (row) => <span className="u-mono text-meta text-ink-2">{row.order.orderNumber}</span>,
            },
            {
              key: "buyer",
              label: t("invoices.buyer"),
              render: ({ order }) =>
                (arabic ? order.company?.nameAr : null) ?? order.company?.nameEn ?? `${order.user.firstName} ${order.user.lastName}`,
            },
            {
              key: "supplier",
              label: t("invoices.supplier"),
              hideOnMobile: true,
              // A delivery invoice is the platform's own; otherwise the row names the sellers whose goods it invoices.
              render: ({ onBehalfOf }) =>
                onBehalfOf.length
                  ? list.format(onBehalfOf.map((seller) => (arabic ? seller.businessNameAr : null) ?? seller.businessNameEn))
                  : t("invoices.platformSale"),
            },
            {
              key: "total",
              label: t("invoices.total"),
              numeric: true,
              render: (row) => <Num value={formatCurrency(Number(row.totalAmount), row.currency as SupportedCurrency)} />,
            },
            {
              key: "status",
              label: t("invoices.status"),
              render: (row) =>
                row.holdReason ? (
                  <div className="space-y-1">
                    <StatusPill tone="warning">{t("invoices.held")}</StatusPill>
                    <p className="u-meta max-w-xs text-ink-3">{zatcaText(t, row.holdReason)}</p>
                  </div>
                ) : (
                  <StatusPill tone={row.submissionStatus === "REPORTED" || row.submissionStatus === "CLEARED" ? "success" : "warning"}>
                    {statuses(row.submissionStatus)}
                  </StatusPill>
                ),
            },
            {
              key: "issued",
              label: t("invoices.issued"),
              hideOnMobile: true,
              render: (row) => (
                <span className="whitespace-nowrap text-ink-2">
                  {row.issuedAt ? formatCalendarDate(row.issuedAt, locale) : t("invoices.notIssued")}
                </span>
              ),
            },
            {
              key: "open",
              label: t("invoices.open"),
              render: (row) => (
                <Link href={`/vat/zatca/invoices/${row.id}`} className="u-ui text-primary-ink underline-offset-4 hover:underline">
                  {t("invoices.open")}
                </Link>
              ),
            },
          ]}
          empty={<EmptyState eyebrow={t("platform.eyebrow")} headline={t("invoices.empty")} />}
          footer={
            <Pager
              page={page}
              totalPages={Math.max(1, Math.ceil(total / limit))}
              hrefFor={(target) => `/vat/zatca/invoices?page=${target}`}
              summary={t("invoices.footer", { count: total })}
            />
          }
        />
      </div>
    </AdminLayout>
  );
}
