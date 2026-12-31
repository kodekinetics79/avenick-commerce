import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireSellerPermission } from "@/lib/auth";
import { SELLER_SALES_LINE_WHERE, SELLER_TAX_DOCUMENT_WHERE, db, getSellerRefundedByLine, getSellerReportTotals } from "@avenick/database";
import { formatCurrency, isSupportedCurrency } from "@avenick/utils";
import { SellerLayout } from "@/components/layout/seller-layout";
import { CellGrid, Dateline, EmptyState, PageHeader, Stat, Surface } from "@avenick/ui";
import { Download, FileSpreadsheet, Package, Receipt, RotateCcw, ShoppingCart, Wallet } from "lucide-react";

export async function generateMetadata() {
  const t = await getTranslations("sellerOps.reports");
  return { title: t("title") };
}

/** Rows per download. Headline figures are not limited by it. */
const EXPORT_LIMIT = 1000;

function money(value: number, currency: string, locale: string) {
  return isSupportedCurrency(currency) ? formatCurrency(value, currency, locale === "ar" ? "ar" : "en") : `${currency} ${value.toFixed(2)}`;
}

function csvCell(value: unknown) {
  const text = String(value ?? "");
  // A plain negative amount is data, not a formula; quoting it would stop a spreadsheet summing it.
  const safe = /^[=+\-@]/.test(text.trimStart()) && !/^-\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function downloadData(rows: Array<Array<string | number>>) {
  return `data:text/csv;charset=utf-8,${encodeURIComponent(rows.map((row) => row.map(csvCell).join(",")).join("\n"))}`;
}

export default async function ReportsPage() {
  const t = await getTranslations("sellerOps.reports");
  const locale = await getLocale();
  const { seller, membership } = await requireSellerPermission("analytics.view");
  const can = (...permissions: string[]) => membership.permissions.includes("*")
    || permissions.some(permission => membership.permissions.includes(permission));
  const canFinance = can("finance.view");
  const canInventory = can("inventory.view", "inventory.manage");
  const canReturns = can("returns.view", "returns.manage");
  // Every figure comes from getSellerReportTotals, which covers all rows. The
  // row lists exist only for the downloads, which are capped and say so.
  const [totals, refunded, lines, inventory, inventoryCount, documents] = await Promise.all([
    getSellerReportTotals(seller.id),
    getSellerRefundedByLine(seller.id),
    db.orderItem.findMany({
      where: SELLER_SALES_LINE_WHERE(seller.id),
      orderBy: { createdAt: "desc" },
      take: EXPORT_LIMIT,
      include: { order: { select: { orderNumber: true, currency: true, createdAt: true, user: { select: { firstName: true, lastName: true } }, company: { select: { nameEn: true } } } } },
    }),
    canInventory ? db.inventoryStock.findMany({
      where: { product: { sellerId: seller.id, deletedAt: null } },
      include: { product: { select: { sku: true, nameEn: true } }, location: { include: { warehouse: { select: { nameEn: true } } } } },
      orderBy: { updatedAt: "desc" },
      take: EXPORT_LIMIT,
    }) : [],
    canInventory ? db.inventoryStock.count({ where: { product: { sellerId: seller.id, deletedAt: null } } }) : 0,
    canFinance ? db.zatcaDocument.findMany({
      where: SELLER_TAX_DOCUMENT_WHERE(seller.id),
      include: { originalDocument: { select: { number: true } }, taxInvoice: { select: { currency: true, order: { select: { orderNumber: true } } } } },
      orderBy: [{ issuedAt: "desc" }, { icv: "desc" }],
      take: EXPORT_LIMIT,
    }) : [],
  ]);

  const perCurrency = (rows: Array<{ currency: string; amount: unknown }>) =>
    rows.map((row) => money(Number(row.amount), row.currency, locale)).join(" · ") || "—";
  // Total is before refunds; Net adds up to the sales figure above.
  const salesCsv = downloadData([
    [t("columns.order"), t("columns.date"), t("columns.sku"), t("columns.product"), t("columns.buyer"), t("columns.quantity"), t("columns.currency"), t("columns.total"), t("columns.refunded"), t("columns.net")],
    ...lines.map((line) => {
      const back = Number(refunded.get(line.id) ?? 0);
      return [line.order.orderNumber, line.order.createdAt.toISOString(), line.sku, line.nameEn, line.order.company?.nameEn ?? `${line.order.user.firstName} ${line.order.user.lastName}`.trim(), line.quantity, line.order.currency, Number(line.total).toFixed(2), back.toFixed(2), (Number(line.total) - back).toFixed(2)];
    }),
  ]);
  const inventoryCsv = downloadData([
    [t("columns.sku"), t("columns.product"), t("columns.warehouse"), t("columns.onHand"), t("columns.reserved"), t("columns.available")],
    ...inventory.map((row) => [row.product?.sku ?? "", row.product?.nameEn ?? "", row.location.warehouse.nameEn, row.qty, row.reservedQty, row.qty - row.reservedQty]),
  ]);

  // Credit notes are negative rows, so the VAT column adds up to net VAT.
  const taxDocuments = documents.map((document) => {
    const invoice = document.typeCode === "388";
    const signed = (value: unknown) => ((invoice ? 1 : -1) * Number(value)).toFixed(2);
    return [invoice ? t("columns.invoice") : t("columns.creditNote"), document.number, document.originalDocument?.number ?? "", document.issuedAt.toISOString(), document.taxInvoice.order.orderNumber, document.taxInvoice.currency, signed(document.netAmount), signed(document.vatAmount), signed(document.totalAmount)];
  });
  const invoicesCsv = downloadData([
    [t("columns.document"), t("columns.number"), t("columns.originalInvoice"), t("columns.date"), t("columns.order"), t("columns.currency"), t("columns.net"), t("columns.vat"), t("columns.total")],
    ...taxDocuments,
  ]);

  const reportRows = [
    { key: "sales", title: t("reports.sales"), description: t("reports.salesBody"), href: salesCsv, icon: ShoppingCart, count: totals.salesLineCount, shown: lines.length },
    ...(canInventory ? [{ key: "inventory", title: t("reports.inventory"), description: t("reports.inventoryBody"), href: inventoryCsv, icon: Package, count: inventoryCount, shown: inventory.length }] : []),
    ...(canReturns ? [{ key: "returns", title: t("reports.returns"), description: t("reports.returnsBody"), icon: RotateCcw, count: totals.returnCount }] : []),
    ...(canFinance ? [{ key: "invoices", title: t("reports.invoices"), description: t("reports.invoicesBody"), href: invoicesCsv, icon: Receipt, count: totals.invoiceCount, shown: taxDocuments.length }] : []),
    ...(canFinance ? [{ key: "payouts", title: t("reports.payouts"), description: t("reports.payoutsBody"), icon: Wallet, count: totals.payoutCount }] : []),
  ];

  return (
    <SellerLayout sellerName={seller.businessNameEn} tier={seller.tier} permissions={membership.permissions}>
      <div className="space-y-block">
        <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("description")} dateline={t("dateline")} />
        <CellGrid cols={{ base: 2, lg: 4 }}>
          <Stat label={t("kpi.sales")} value={perCurrency(totals.salesByCurrency)} rank="section" icon={ShoppingCart} note={t("kpi.salesNote", { rows: String(totals.salesLineCount) })} />
          {canReturns && <Stat label={t("kpi.returns")} value={perCurrency(totals.refundsByCurrency)} icon={RotateCcw} note={t("kpi.returnsNote", { rows: String(totals.returnCount) })} />}
          {canFinance && <Stat label={t("kpi.commission")} value={perCurrency(totals.commissionByCurrency)} icon={Receipt} note={t("kpi.commissionNote", { rows: String(totals.commissionCount) })} />}
          {canFinance && <Stat label={t("kpi.payouts")} value={perCurrency(totals.pendingPayoutByCurrency)} icon={Wallet} note={t("kpi.payoutsNote", { rows: String(totals.payoutCount) })} />}
        </CellGrid>
        {reportRows.length === 0 ? <EmptyState headline={t("empty")} body={t("emptyBody")} /> : (
          <Surface rung={2} className="divide-y divide-hairline overflow-hidden">
            {reportRows.map((report) => {
              const Icon = report.icon;
              return (
                <div key={report.key} className="flex flex-wrap items-start gap-4 p-4">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-nested bg-neutral-soft text-ink-2"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="u-ui font-medium text-ink-1">{report.title}</p>
                    <p className="u-meta mt-1 text-ink-2">{report.description}</p>
                    <Dateline className="mt-1">
                      {report.shown !== undefined && report.shown < report.count
                        ? t("rowsCapped", { count: report.count, shown: String(report.shown), total: String(report.count) })
                        : t("rows", { count: report.count, n: String(report.count) })}
                    </Dateline>
                  </div>
                  {report.href ? <a href={report.href} download={`seller-${report.key}.csv`} className="inline-flex min-h-9 items-center gap-2 rounded-nested bg-primary px-3 text-ui font-medium text-ink-inv"><Download className="h-3.5 w-3.5" aria-hidden="true" />{t("export")}</a> : <Link href={report.key === "returns" ? "/returns" : "/payouts"} className="inline-flex min-h-9 items-center rounded-nested border border-border px-3 text-ui text-ink-1">{t("open")}</Link>}
                </div>
              );
            })}
          </Surface>
        )}
        <Dateline><FileSpreadsheet className="inline h-3.5 w-3.5" aria-hidden="true" /> {t("exportNote", { limit: String(EXPORT_LIMIT) })}</Dateline>
      </div>
    </SellerLayout>
  );
}
