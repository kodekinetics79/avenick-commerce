import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireSellerPermission } from "@/lib/auth";
import { db } from "@avenick/database";
import { formatCurrency, isSupportedCurrency } from "@avenick/utils";
import { SellerLayout } from "@/components/layout/seller-layout";
import { CellGrid, Dateline, EmptyState, PageHeader, Stat, Surface } from "@avenick/ui";
import { Download, FileSpreadsheet, Package, Receipt, RotateCcw, ShoppingCart, Wallet } from "lucide-react";

export async function generateMetadata() {
  const t = await getTranslations("sellerOps.reports");
  return { title: t("title") };
}

function money(value: number, currency: string) {
  return isSupportedCurrency(currency) ? formatCurrency(value, currency) : `${currency} ${value.toFixed(2)}`;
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
  const { seller, membership } = await requireSellerPermission("analytics.view");
  const can = (...permissions: string[]) => membership.permissions.includes("*")
    || permissions.some(permission => membership.permissions.includes(permission));
  const canFinance = can("finance.view");
  const canInventory = can("inventory.view", "inventory.manage");
  const canReturns = can("returns.view", "returns.manage");
  const [lines, inventory, returns, invoices, payouts, commissions] = await Promise.all([
    db.orderItem.findMany({
      where: { sellerId: seller.id, status: { not: "CANCELLED" }, order: { paymentStatus: "PAID", status: { notIn: ["CANCELLED", "PENDING_PAYMENT"] } } },
      orderBy: { createdAt: "desc" },
      take: 1000,
      include: { order: { select: { orderNumber: true, currency: true, createdAt: true, user: { select: { firstName: true, lastName: true } }, company: { select: { nameEn: true } } } } },
    }),
    canInventory ? db.inventoryStock.findMany({
      where: { product: { sellerId: seller.id, deletedAt: null } },
      include: { product: { select: { sku: true, nameEn: true } }, location: { include: { warehouse: { select: { nameEn: true } } } } },
      take: 1000,
    }) : [],
    canReturns ? db.returnRequest.findMany({ where: { sellerId: seller.id }, include: { order: { select: { orderNumber: true, currency: true } }, refund: { select: { status: true, amount: true } } }, orderBy: { createdAt: "desc" }, take: 500 }) : [],
    canFinance ? db.taxInvoice.findMany({ where: { sellerId: seller.id, issuedAt: { not: null } }, include: { order: { select: { orderNumber: true } }, creditNotes: { orderBy: { issuedAt: "asc" } } }, orderBy: { issuedAt: "desc" }, take: 500 }) : [],
    canFinance ? db.sellerPayout.findMany({ where: { sellerId: seller.id }, orderBy: { createdAt: "desc" }, take: 500 }) : [],
    canFinance ? db.commission.findMany({ where: { sellerId: seller.id }, orderBy: { createdAt: "desc" }, take: 1000 }) : [],
  ]);

  const currencies = [...new Set(lines.map(line => line.order.currency))].sort();
  const salesByCurrency = new Map<string, number>();
  for (const line of lines) salesByCurrency.set(line.order.currency, (salesByCurrency.get(line.order.currency) ?? 0) + Number(line.total));
  const paidSales = lines.length;
  const groupMoney = (rows: Array<{ currency: string; amount: unknown }>) => {
    const totals = new Map<string, number>();
    for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + Number(row.amount));
    return [...totals.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([currency, amount]) => money(amount, currency))
      .join(" · ") || "—";
  };
  const returnValue = groupMoney(returns.filter(row => row.refund?.status === "COMPLETED").map((row) => ({
    currency: row.order.currency,
    amount: row.refund!.amount,
  })));
  const commissionValue = groupMoney(commissions.map((row) => ({ currency: row.currency, amount: row.amount })));
  const pendingPayout = groupMoney(
    payouts
      .filter((row) => ["PENDING", "PROCESSING"].includes(row.status))
      .map((row) => ({ currency: row.currency, amount: row.amount })),
  );
  const salesCsv = downloadData([
    [t("columns.order"), t("columns.date"), t("columns.sku"), t("columns.product"), t("columns.buyer"), t("columns.quantity"), t("columns.currency"), t("columns.total")],
    ...lines.map((line) => [line.order.orderNumber, line.order.createdAt.toISOString(), line.sku, line.nameEn, line.order.company?.nameEn ?? `${line.order.user.firstName} ${line.order.user.lastName}`.trim(), line.quantity, line.order.currency, Number(line.total).toFixed(2)]),
  ]);
  const inventoryCsv = downloadData([
    [t("columns.sku"), t("columns.product"), t("columns.warehouse"), t("columns.onHand"), t("columns.reserved"), t("columns.available")],
    ...inventory.map((row) => [row.product?.sku ?? "", row.product?.nameEn ?? "", row.location.warehouse.nameEn, row.qty, row.reservedQty, row.qty - row.reservedQty]),
  ]);

  // Credit notes are negative rows, so the VAT column adds up to net VAT.
  const taxDocuments = invoices.flatMap((invoice) => [
    [t("columns.invoice"), invoice.invoiceNo ?? "", "", invoice.issuedAt?.toISOString() ?? "", invoice.order.orderNumber, invoice.currency, Number(invoice.netAmount).toFixed(2), Number(invoice.vatAmount).toFixed(2), Number(invoice.totalAmount).toFixed(2)],
    ...invoice.creditNotes.map((note) => [t("columns.creditNote"), note.creditNoteNo, invoice.invoiceNo ?? "", note.issuedAt.toISOString(), invoice.order.orderNumber, note.currency, (-Number(note.netAmount)).toFixed(2), (-Number(note.vatAmount)).toFixed(2), (-Number(note.totalAmount)).toFixed(2)]),
  ]);
  const invoicesCsv = downloadData([
    [t("columns.document"), t("columns.number"), t("columns.originalInvoice"), t("columns.date"), t("columns.order"), t("columns.currency"), t("columns.net"), t("columns.vat"), t("columns.total")],
    ...taxDocuments,
  ]);

  const reportRows = [
    { key: "sales", title: t("reports.sales"), description: t("reports.salesBody"), href: salesCsv, icon: ShoppingCart, count: lines.length },
    ...(canInventory ? [{ key: "inventory", title: t("reports.inventory"), description: t("reports.inventoryBody"), href: inventoryCsv, icon: Package, count: inventory.length }] : []),
    ...(canReturns ? [{ key: "returns", title: t("reports.returns"), description: t("reports.returnsBody"), icon: RotateCcw, count: returns.length }] : []),
    ...(canFinance ? [{ key: "invoices", title: t("reports.invoices"), description: t("reports.invoicesBody"), href: invoicesCsv, icon: Receipt, count: taxDocuments.length }] : []),
    ...(canFinance ? [{ key: "payouts", title: t("reports.payouts"), description: t("reports.payoutsBody"), icon: Wallet, count: payouts.length }] : []),
  ];

  return (
    <SellerLayout sellerName={seller.businessNameEn} tier={seller.tier} permissions={membership.permissions}>
      <div className="space-y-block">
        <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("description")} dateline={t("dateline")} />
        <CellGrid cols={{ base: 2, lg: 4 }}>
          <Stat label={t("kpi.sales")} value={currencies.map((currency) => money(salesByCurrency.get(currency) ?? 0, currency)).join(" · ") || "—"} rank="section" icon={ShoppingCart} note={t("kpi.salesNote", { rows: String(paidSales) })} />
          {canReturns && <Stat label={t("kpi.returns")} value={returnValue} icon={RotateCcw} note={t("kpi.returnsNote", { rows: String(returns.length) })} />}
          {canFinance && <Stat label={t("kpi.commission")} value={commissionValue} icon={Receipt} note={t("kpi.commissionNote", { rows: String(commissions.length) })} />}
          {canFinance && <Stat label={t("kpi.payouts")} value={pendingPayout} icon={Wallet} note={t("kpi.payoutsNote", { rows: String(payouts.length) })} />}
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
                    <Dateline className="mt-1">{t("rows", { count: report.count, n: String(report.count) })}</Dateline>
                  </div>
                  {report.href ? <a href={report.href} download={`seller-${report.key}.csv`} className="inline-flex min-h-9 items-center gap-2 rounded-nested bg-primary px-3 text-ui font-medium text-ink-inv"><Download className="h-3.5 w-3.5" aria-hidden="true" />{t("export")}</a> : <Link href={report.key === "returns" ? "/returns" : "/payouts"} className="inline-flex min-h-9 items-center rounded-nested border border-border px-3 text-ui text-ink-1">{t("open")}</Link>}
                </div>
              );
            })}
          </Surface>
        )}
        <Dateline><FileSpreadsheet className="inline h-3.5 w-3.5" aria-hidden="true" /> {t("exportNote")}</Dateline>
      </div>
    </SellerLayout>
  );
}
