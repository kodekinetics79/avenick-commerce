import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireSellerAnyPermission } from "@/lib/auth";
import { SellerLayout } from "@/components/layout/seller-layout";
import { orderStatusMeta } from "@/components/orders/status-meta";
import { getSellerLinesToFulfil } from "@avenick/database";
import { Button, EmptyState, LedgerTable, PageHeader, StatusPill } from "@avenick/ui";

export async function generateMetadata() {
  const t = await getTranslations("sellerOps");
  return { title: t("toFulfil.title") };
}

/** The lines behind the dashboard's "Order lines to fulfil" figure. */
export default async function LinesToFulfilPage() {
  const { seller, membership } = await requireSellerAnyPermission(["orders.view", "orders.fulfill"]);
  const t = await getTranslations("sellerOps");
  const locale = await getLocale();
  const { lines, total } = await getSellerLinesToFulfil(seller.id);
  const dateFormat = new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" });

  return (
    <SellerLayout sellerName={seller.businessNameEn} tier={seller.tier} permissions={membership.permissions}>
      <div className="space-y-stack">
        <PageHeader
          eyebrow={t("orders.eyebrow")}
          title={t("toFulfil.title")}
          dateline={t("toFulfil.dateline", { shown: String(lines.length), total: String(total) })}
          actions={
            <Button variant="link" size="sm" asChild>
              <Link href="/orders">{t("toFulfil.allOrders")}</Link>
            </Button>
          }
        />
        <LedgerTable
          rows={lines}
          getRowKey={(line) => line.id}
          columns={[
            {
              key: "order",
              label: t("orders.table.columns.order"),
              render: (line) => (
                <Link href={`/orders/${line.order.id}`} className="u-mono u-focus rounded-nested text-primary-ink hover:underline">
                  {line.order.orderNumber}
                </Link>
              ),
            },
            {
              key: "placed",
              label: t("orders.table.columns.placed"),
              hideOnMobile: true,
              render: (line) => dateFormat.format(line.order.createdAt),
            },
            {
              key: "product",
              label: t("toFulfil.columns.product"),
              render: (line) => (
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink-1">{(locale === "ar" && line.nameAr) || line.nameEn}</p>
                  <p className="u-meta u-mono truncate text-ink-3">{line.sku}</p>
                </div>
              ),
            },
            { key: "quantity", label: t("toFulfil.columns.quantity"), numeric: true },
            {
              key: "status",
              label: t("orders.table.columns.status"),
              align: "end",
              render: (line) => {
                const meta = orderStatusMeta(line.status);
                return <StatusPill tone={meta.tone}>{meta.labelKey ? t(meta.labelKey) : meta.fallbackLabel}</StatusPill>;
              },
            },
          ]}
          empty={<EmptyState headline={t("toFulfil.emptyHeadline")} body={t("toFulfil.emptyBody")} />}
        />
      </div>
    </SellerLayout>
  );
}
