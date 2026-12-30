import Link from "next/link";
import { requireSellerPermission } from "@/lib/auth";
import { SellerLayout } from "@/components/layout/seller-layout";
import { db } from "@avenick/database";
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
import { ZatcaDeviceForm } from "./zatca-device-form";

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
  const locale = await getLocale();

  const invoices = await db.taxInvoice.findMany({
    // Exact legal supplier scope. "Order contains one of my lines" is not an
    // invoice boundary on a multi-seller marketplace.
    where: { sellerId: seller.id },
    include: {
      order: {
        select: {
          orderNumber: true,
          paymentStatus: true,
          user: { select: { firstName: true, lastName: true } },
          company: { select: { nameEn: true } },
        },
      },
      creditNotes: { orderBy: { issuedAt: "asc" } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  // Only what the ledger records: the invoice's own currency, this seller's
  // share of the lines, its credit notes and whether it has been issued.
  const rows = invoices.map((inv) => {
    const accepted = ["REPORTED", "CLEARED"].includes(inv.submissionStatus);
    const issued = Boolean(inv.issuedAt) || accepted;
    const creditNotes = (inv.creditNotes ?? []).map((note) => ({
      id: note.id,
      number: note.creditNoteNo,
      total: Number(note.totalAmount),
    }));
    return {
      id: inv.id,
      invoiceNo: inv.invoiceNo ?? t("notIssued"),
      orderNumber: inv.order.orderNumber,
      buyer:
        inv.order.company?.nameEn ?? `${inv.order.user.firstName} ${inv.order.user.lastName}`.trim(),
      currency: inv.currency as string,
      total: Number(inv.totalAmount),
      vat: Number(inv.vatAmount),
      credited: creditNotes.reduce((sum, note) => sum + note.total, 0),
      creditNotes,
      issuedAt: inv.issuedAt,
      issued,
      downloadable: issued && Boolean(inv.signedXml ?? inv.unsignedXml),
      draftReasons:
        (inv.sellerSnapshot as { draftReasons?: string[] } | null | undefined)?.draftReasons ?? [],
      status: inv.submissionStatus,
    };
  });

  const issuedRows = rows.filter((row) => row.issued);
  const draftRows = rows.filter((row) => !row.issued);
  const totalIssued = perCurrency(
    issuedRows.map((r) => ({ currency: r.currency, amount: r.total - r.credited })),
  );
  const totalDraft = perCurrency(draftRows.map((r) => ({ currency: r.currency, amount: r.total })));

  // The device settings only matter to a Saudi seller who may change settings.
  const permissions = membership.permissions;
  const canConfigureDevice =
    seller.country === "SA" && (permissions.includes("*") || permissions.includes("settings.manage"));
  const device = canConfigureDevice
    ? await db.sellerZatcaConfiguration.findUnique({ where: { sellerId: seller.id } })
    : null;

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
        />

        {/* Nothing signs or submits to ZATCA (docs/zatca-einvoicing.md), so no
            invoice here is cleared or reported. Said before any figure. */}
        <Surface tone="warning" className="space-y-1 p-4" role="note">
          <p className="u-ui max-w-prose font-medium text-ink-1">{t("notConnected")}</p>
          <p className="u-ui max-w-prose text-ink-2">{t("issueYourself")}</p>
        </Surface>

        {/* Two cells in one hairline-divided panel rather than two coloured
            tiles. The amber-500 wash the unpaid tile used to carry is a raw
            palette value with no dark counterpart and no token behind it; the
            state is carried by the chip, which resolves in both themes. */}
        <CellGrid cols={{ base: 1, sm: 2 }}>
          <Stat
            label={t("issuedTotal")}
            value={totalIssued}
            rank="section"
            icon={CheckCircle}
            chip={issuedRows.length > 0 ? "success" : "neutral"}
            note={t("issuedNote", { count: issuedRows.length, n: String(issuedRows.length) })}
          />
          <Stat
            label={t("draftTotal")}
            value={totalDraft}
            rank="section"
            icon={Clock}
            chip={draftRows.length > 0 ? "warning" : "neutral"}
            note={t("draftNote", { count: draftRows.length, n: String(draftRows.length) })}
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
              render: (row) => (
                <span className="block">
                  <span className="u-mono text-meta font-medium text-ink-1">{row.invoiceNo}</span>
                  {row.creditNotes.map((note) => (
                    <span key={note.id} className="u-meta mt-1 block text-ink-2">
                      <a className="u-focus underline" href={`/api/credit-notes/${note.id}/xml`} download>
                        {t("creditNote", { number: note.number })}
                      </a>{" "}
                      <span dir="ltr">−{money(note.total, row.currency)}</span>
                    </span>
                  ))}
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
              render: (row) =>
                row.issued ? (
                  <span className="block">
                    <StatusPill tone="success">
                      <CheckCircle className="h-3 w-3" aria-hidden="true" /> {t("statusIssued")}
                    </StatusPill>
                    <span className="u-meta mt-1 block text-ink-3">
                      {row.status === "CLEARED"
                        ? t("cleared")
                        : row.status === "REPORTED"
                          ? t("reported")
                          : t("notSubmitted")}
                    </span>
                  </span>
                ) : (
                  <span className="block max-w-[18rem]">
                    <StatusPill tone="warning">
                      <Clock className="h-3 w-3" aria-hidden="true" /> {t(`status.${row.status}`)}
                    </StatusPill>
                    {(row.draftReasons.length > 0 ? row.draftReasons : ["PENDING"]).map((reason) => (
                      <span key={reason} className="u-meta mt-1 block text-ink-2">
                        {t(`reason.${reason}` as "reason.PENDING")}
                      </span>
                    ))}
                  </span>
                ),
            },
            {
              key: "file",
              label: "",
              align: "end",
              render: (row) =>
                // A download only where a file was actually stored. A button that
                // does nothing is a promise, not a feature.
                row.downloadable ? (
                  <Button variant="link" size="sm" asChild>
                    <a href={`/api/invoices/${row.id}/xml`}>
                      <Download className="h-3 w-3" aria-hidden="true" /> XML
                      <span className="sr-only">{t("fileFor", { invoice: row.invoiceNo })}</span>
                    </a>
                  </Button>
                ) : (
                  <span className="u-meta text-ink-3">{t("noFile")}</span>
                ),
            },
          ]}
          empty={
            <EmptyState
              variant="certificate"
              glyph={<FileText />}
              eyebrow={t("emptyEyebrow")}
              headline={t("emptyHeadline")}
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

        {canConfigureDevice && (
          <ZatcaDeviceForm
            initial={{
              deviceSerial: device?.deviceSerial ?? "",
              environment: device?.environment ?? "SANDBOX",
              enabled: device?.enabled ?? false,
            }}
          />
        )}
      </div>
    </SellerLayout>
  );
}
