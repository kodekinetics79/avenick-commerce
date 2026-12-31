import Link from "next/link";
import { requireSellerPermission } from "@/lib/auth";
import { SellerLayout } from "@/components/layout/seller-layout";
import { db, invoiceDocuments } from "@avenick/database";
import { formatCurrency, isSupportedCurrency } from "@avenick/utils";
import { getLocale, getTranslations } from "next-intl/server";
import { platformName } from "@avenick/utils/portal-config";
import { formatCalendarDate } from "@/lib/localized-date";
import {
  Button,
  CellGrid,
  Dateline,
  EmptyState,
  LedgerTable,
  PageHeader,
  Stat,
  StatusPill,
  Surface,
} from "@avenick/ui";
import { CheckCircle, Clock, Download, FileText } from "lucide-react";

export async function generateMetadata() {
  const t = await getTranslations("sellerRelations.invoices");
  return { title: t("metaTitle") };
}

/** An unsupported code is printed verbatim rather than dressed in another currency's symbol. */
function money(amount: number, currency: string): string {
  if (isSupportedCurrency(currency)) return formatCurrency(amount, currency);
  return `${currency} ${amount.toFixed(2)}`;
}

/** Sum amounts per currency and render "AED 1,200 · SAR 300", or "—" when empty. */
function perCurrency(rows: Array<{ currency: string; amount: number }>): string {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.currency, (totals.get(r.currency) ?? 0) + r.amount);
  const parts = [...totals.entries()]
    .filter(([, v]) => v > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([c, v]) => money(v, c));
  return parts.length > 0 ? parts.join(" · ") : "—";
}

export default async function InvoicesPage() {
  const { seller, membership } = await requireSellerPermission("finance.view");
  const t = await getTranslations("sellerRelations.invoices");
  const tz = await getTranslations("sellerInvoicing.list");
  const locale = await getLocale();

  const invoices = await db.taxInvoice.findMany({
    // Exact legal supplier scope. "Order contains one of my lines" is not an
    // invoice boundary on a multi-seller marketplace.
    where: { sellerId: seller.id },
    include: {
      // Whether the invoice itself was signed by a test unit.
      zatcaDocuments: {
        where: { documentKey: { startsWith: "INVOICE:" } },
        select: { id: true, documentKey: true, isTest: true },
      },
      order: {
        select: {
          orderNumber: true,
          paymentStatus: true,
          user: { select: { firstName: true, lastName: true } },
          company: { select: { nameEn: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const unit = await db.zatcaUnit.findFirst({
    where: { supplierKey: seller.id, environment: "PRODUCTION" },
    select: { status: true, activatedAt: true, vatNumber: true },
  });
  // A unit of an earlier VAT number can be active to send what it has signed, and signs nothing new.
  const profile = unit && (await db.zatcaTaxProfile.findUnique({ where: { supplierKey: seller.id }, select: { vatNumber: true } }));
  const producing = unit?.status === "ACTIVE" && unit.vatNumber === profile?.vatNumber;
  // The activation date survives a suspension and a reconnection, and the daily run issues
  // what was paid since it. Issuing those elsewhere meanwhile would invoice a sale twice.
  const pausedSince = producing ? null : (unit?.activatedAt ?? null);
  const canManage = membership.permissions.includes("*") || membership.permissions.includes("settings.manage");
  // A cleared record downloads ZATCA's cleared copy, and the sandbox returns none.
  const cleared = invoices.filter((inv) => inv.submissionStatus === "CLEARED").map((inv) => inv.id);
  const withoutCopy = new Set(
    cleared.length
      ? (
          await db.zatcaDocument.findMany({
            where: { supplierKey: seller.id, status: "CLEARED", clearedXml: null, taxInvoiceId: { in: cleared } },
            select: { id: true },
          })
        ).map((document) => document.id)
      : [],
  );

  // Only what the ledger records: the invoice's own currency, this seller's
  // share of the lines, and whether the order is paid. There is no due date on
  // a TaxInvoice, so the "30 days from issue" due date and the "overdue" status
  // this page used to derive from it are gone — they were invented terms.
  const rows = invoices.map((inv) => ({
    id: inv.id,
    invoiceNo: inv.invoiceNo,
    orderNumber: inv.order.orderNumber,
    buyer:
      inv.order.company?.nameEn ?? `${inv.order.user.firstName} ${inv.order.user.lastName}`.trim(),
    currency: inv.currency as string,
    total: Number(inv.totalAmount),
    vat: Number(inv.vatAmount),
    issuedAt: inv.issuedAt,
    downloadable:
      Boolean(inv.signedXml && ["REPORTED", "CLEARED"].includes(inv.submissionStatus)) &&
      !withoutCopy.has(invoiceDocuments(inv).at(-1)?.id ?? ""),
    status: inv.submissionStatus,
    // The platform's invoice for this seller's goods is read, not managed, here.
    own: (inv.supplierKey ?? inv.sellerId) === seller.id,
    test: invoiceDocuments(inv).at(-1)?.isTest ?? false,
    held: inv.submissionStatus === "DRAFT" && !!inv.holdReason,
  }));

  const paidRows = rows.filter((row) => !row.test && ["REPORTED", "CLEARED"].includes(row.status));
  const unpaidRows = rows.filter((row) => !["REPORTED", "CLEARED"].includes(row.status));
  const totalPaid = perCurrency(paidRows.map((r) => ({ currency: r.currency, amount: r.total })));
  const totalUnpaid = perCurrency(
    unpaidRows.map((r) => ({ currency: r.currency, amount: r.total })),
  );

  return (
    <SellerLayout
      sellerName={seller.businessNameEn}
      tier={seller.tier}
      permissions={membership.permissions}
    >
      <div className="space-y-block">
        <PageHeader
          className="mb-0"
          eyebrow={t("eyebrow")}
          title={t("title")}
          description={t("description")}
          // LAW E, and it is the whole reason this page can be trusted: the
          // figures are this seller's slice of each order, in the invoice's own
          // currency, summed per currency and never converted.
          dateline={t("dateline")}
          actions={
            canManage ? (
              <Button variant="secondary" size="sm" asChild>
                <Link href="/invoicing">{tz("setup")}</Link>
              </Button>
            ) : undefined
          }
        />

        {/* Said before any figure: until a production unit is active, nothing
            here is signed for the seller and the records are drafts. */}
        {producing ? (
          <Surface tone="warning" className="p-4" role="note">
            <p className="u-ui max-w-prose text-ink-1">{tz("productionActive")}</p>
          </Surface>
        ) : (
          <Surface tone="warning" className="space-y-1 p-4" role="note">
            <p className="u-ui max-w-prose font-medium text-ink-1">{t(pausedSince ? "paused" : "notConnected")}</p>
            <p className="u-ui max-w-prose text-ink-2">
              {pausedSince
                ? t("pausedAction", { date: formatCalendarDate(pausedSince, locale) })
                : t("issueYourself")}
            </p>
          </Surface>
        )}

        {/* Two cells in one hairline-divided panel rather than two coloured
            tiles. The amber-500 wash the unpaid tile used to carry is a raw
            palette value with no dark counterpart and no token behind it; the
            state is carried by the chip, which resolves in both themes. */}
        <CellGrid cols={{ base: 1, sm: paidRows.length > 0 ? 2 : 1 }}>
          {paidRows.length > 0 && (
            <Stat
              label={t("accepted")}
              value={totalPaid}
              rank="section"
              icon={CheckCircle}
              chip="success"
              note={t("acceptedNote", { rows: String(paidRows.length) })}
            />
          )}
          <Stat
            label={t("unpaid")}
            value={totalUnpaid}
            rank="section"
            icon={Clock}
            chip={unpaidRows.length > 0 ? "warning" : "neutral"}
            note={t("unpaidNote", { count: unpaidRows.length, n: String(unpaidRows.length) })}
          />
        </CellGrid>

        <LedgerTable
          rows={rows}
          getRowKey={(row) => row.id}
          density="compact"
          dateline={t("tableDateline")}
          footer={t("footer", { count: rows.length, n: String(rows.length) })}
          columns={[
            {
              key: "invoiceNo",
              label: t("invoice"),
              // Monospace is for numbers: it pulls Arabic words apart.
              render: (row) => (
                <span className={`${row.invoiceNo ? "u-mono " : ""}text-meta font-medium text-ink-1`}>
                  {row.invoiceNo ?? t("notIssued")}
                </span>
              ),
            },
            {
              key: "orderNumber",
              label: t("order"),
              hideOnMobile: true,
              render: (row) => (
                <span className="u-mono text-meta text-ink-3">{row.orderNumber}</span>
              ),
            },
            {
              key: "buyer",
              label: t("buyer"),
              render: (row) => <span className="block max-w-[16rem] truncate">{row.buyer}</span>,
            },
            {
              key: "vat",
              label: t("vat"),
              numeric: true,
              hideOnMobile: true,
              render: (row) => <span className="text-ink-2">{money(row.vat, row.currency)}</span>,
            },
            {
              key: "total",
              label: t("share"),
              numeric: true,
              render: (row) => (
                <span className="font-medium text-ink-1">{money(row.total, row.currency)}</span>
              ),
            },
            {
              key: "issuedAt",
              label: t("issued"),
              hideOnMobile: true,
              render: (row) => (
                <span className="u-meta text-ink-2">
                  {row.issuedAt ? formatCalendarDate(row.issuedAt, locale) : t("notIssued")}
                </span>
              ),
            },
            {
              key: "status",
              label: t("einvoicing"),
              render: (row) => (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {["REPORTED", "CLEARED"].includes(row.status) ? (
                    <StatusPill tone="success">
                      <CheckCircle className="h-3 w-3" aria-hidden="true" />{" "}
                      {t(row.status === "CLEARED" ? "cleared" : "reported")}
                    </StatusPill>
                  ) : (
                    <StatusPill tone="warning">
                      <Clock className="h-3 w-3" aria-hidden="true" /> {t(`status.${row.status}`)}
                    </StatusPill>
                  )}
                  {row.held ? <StatusPill tone="danger">{tz("held")}</StatusPill> : null}
                  {row.test ? <StatusPill tone="neutral">{tz("test")}</StatusPill> : null}
                </span>
              ),
            },
            {
              key: "file",
              label: "",
              align: "end",
              render: (row) =>
                row.own ? (
                  <span className="inline-flex flex-wrap items-center justify-end gap-3">
                    <Button variant="link" size="sm" asChild>
                      <Link href={`/invoices/${row.id}`}>
                        {tz("open")}
                        <span className="sr-only">{t("fileFor", { invoice: row.invoiceNo ?? t("notIssued") })}</span>
                      </Link>
                    </Button>
                    {/* A download only where a file was actually stored. A button
                        that does nothing is a promise, not a feature. */}
                    {row.downloadable ? (
                      <Button variant="link" size="sm" asChild>
                        <a href={`/api/invoices/${row.id}/xml`}>
                          <Download className="h-3 w-3" aria-hidden="true" /> XML
                          <span className="sr-only">{t("fileFor", { invoice: row.invoiceNo ?? t("notIssued") })}</span>
                        </a>
                      </Button>
                    ) : (
                      <span className="u-meta text-ink-3">{t("noFile")}</span>
                    )}
                  </span>
                ) : (
                  <span className="u-meta text-ink-3">{tz("platform")}</span>
                ),
            },
          ]}
          empty={
            <EmptyState
              variant="certificate"
              glyph={<FileText />}
              eyebrow={t("emptyEyebrow")}
              headline={t("emptyHeadline")}
              // Nothing issues tax invoices, so this states what is recorded
              // rather than promising when one will appear.
              body={t("emptyBody")}
              action={
                <Button variant="secondary" size="sm" asChild>
                  <Link href="/orders">{t("openOrders")}</Link>
                </Button>
              }
            />
          }
        />

        <Dateline>{t("currencyNote")}</Dateline>
      </div>
    </SellerLayout>
  );
}
