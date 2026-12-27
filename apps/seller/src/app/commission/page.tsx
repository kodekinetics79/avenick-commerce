import { requireSellerPermission } from "@/lib/auth";
import { SellerLayout } from "@/components/layout/seller-layout";
import { platformName } from "@avenick/utils/portal-config";
import { db, Prisma, type Currency } from "@avenick/database";
import { formatCurrency } from "@avenick/utils";
import { getLocale, getTranslations } from "next-intl/server";
import { formatCalendarDate, formatMonth } from "@/lib/localized-date";
import Link from "next/link";
import {
  Button,
  CellGrid,
  Dateline,
  EmptyState,
  Eyebrow,
  LedgerTable,
  PageHeader,
  Stat,
  StatusPill,
  Surface,
  type PillTone,
} from "@avenick/ui";
import { Clock, CreditCard, Percent, Receipt } from "lucide-react";

export async function generateMetadata() {
  const t = await getTranslations("sellerRelations.commission");
  return { title: t("metaTitle") };
}

/** The record table is capped for page weight; every total on this page is computed over all rows. */
const RECENT_LIMIT = 50;

const ZERO = new Prisma.Decimal(0);

/** SellerProfile.commissionRate and Commission.rate are Decimal(5,2) — print what is stored. */
function formatRate(rate: Prisma.Decimal): string {
  return `${Number(rate)}%`;
}

function money(amount: Prisma.Decimal, currency: Currency): string {
  return formatCurrency(Number(amount), currency);
}

type CurrencyTotals = {
  currency: Currency;
  netYtd: Prisma.Decimal;
  netLifetime: Prisma.Decimal;
  unsettled: Prisma.Decimal;
  rows: number;
  unsettledRows: number;
};

type MonthRow = {
  key: string;
  ts: number;
  period: string;
  currency: Currency;
  charged: Prisma.Decimal;
  /** Refund reversals, held as a positive magnitude and rendered as a credit. */
  reversed: Prisma.Decimal;
  rows: number;
  settledRows: number;
  rates: Set<string>;
};

export default async function CommissionPage() {
  const { seller, membership } = await requireSellerPermission("finance.view");
  const t = await getTranslations("sellerRelations.commission");
  const locale = await getLocale();
  const accountRate = seller.commissionRate;

  const [ledger, recent] = await Promise.all([
    db.commission.findMany({
      where: { sellerId: seller.id },
      select: { amount: true, rate: true, currency: true, settledAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
    db.commission.findMany({
      where: { sellerId: seller.id },
      orderBy: { createdAt: "desc" },
      take: RECENT_LIMIT,
      select: {
        id: true,
        amount: true,
        rate: true,
        currency: true,
        settledAt: true,
        createdAt: true,
        order: {
          select: {
            orderNumber: true,
            // Only this seller's lines: commission is accrued per seller on the
            // merchandise value of that seller's own items, VAT excluded.
            items: { where: { sellerId: seller.id }, select: { total: true, vatAmount: true } },
          },
        },
      },
    }),
  ]);

  const yearStart = new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));

  // Money stays in Prisma.Decimal until the moment it is formatted, and is never
  // added across currencies: a seller can accrue in AED and SAR on one account,
  // and a single combined figure would be a number that is true of nothing.
  const totalsByCurrency = new Map<Currency, CurrencyTotals>();
  const months = new Map<string, MonthRow>();

  for (const c of ledger) {
    const totals = totalsByCurrency.get(c.currency) ?? {
      currency: c.currency,
      netYtd: ZERO,
      netLifetime: ZERO,
      unsettled: ZERO,
      rows: 0,
      unsettledRows: 0,
    };
    totals.netLifetime = totals.netLifetime.add(c.amount);
    if (c.createdAt >= yearStart) totals.netYtd = totals.netYtd.add(c.amount);
    if (!c.settledAt) {
      totals.unsettled = totals.unsettled.add(c.amount);
      totals.unsettledRows += 1;
    }
    totals.rows += 1;
    totalsByCurrency.set(c.currency, totals);

    const monthStart = new Date(Date.UTC(c.createdAt.getUTCFullYear(), c.createdAt.getUTCMonth(), 1));
    const key = `${monthStart.getTime()}:${c.currency}`;
    const month = months.get(key) ?? {
      key,
      ts: monthStart.getTime(),
      period: formatMonth(monthStart, locale),
      currency: c.currency,
      charged: ZERO,
      reversed: ZERO,
      rows: 0,
      settledRows: 0,
      rates: new Set<string>(),
    };
    if (c.amount.isNegative()) {
      // Refund reversals copy the rate of the charge they reverse, or 0 when no
      // charge was found — so they are never counted as a rate that was charged.
      month.reversed = month.reversed.add(c.amount.negated());
    } else {
      month.charged = month.charged.add(c.amount);
      month.rates.add(formatRate(c.rate));
    }
    month.rows += 1;
    if (c.settledAt) month.settledRows += 1;
    months.set(key, month);
  }

  const currencyTotals = [...totalsByCurrency.values()].sort((a, b) => b.rows - a.rows);
  const monthRows = [...months.values()].sort(
    (a, b) => b.ts - a.ts || a.currency.localeCompare(b.currency),
  );
  const unsettledRows = currencyTotals.reduce((sum, t) => sum + t.unsettledRows, 0);
  const multiCurrency = currencyTotals.length > 1;

  /**
   * Every money figure on this page is a LIST of per-currency amounts joined by
   * a middot, never a sum. A figure that is genuinely zero (a month's charges
   * fully reversed, say) is a fact about the ledger rather than missing data, so
   * it prints as zero — an em dash there would contradict the record count
   * printed beside it.
   */
  const linesFor = (pick: (t: CurrencyTotals) => Prisma.Decimal): string => {
    const lines = currencyTotals
      .filter((t) => !pick(t).isZero())
      .map((t) => money(pick(t), t.currency));
    if (lines.length === 0 && currencyTotals.length > 0)
      return money(ZERO, currencyTotals[0].currency);
    if (lines.length === 0) return "—";
    return lines.join(" · ");
  };

  /**
   * How the rate is applied. Everything stated here is implemented in
   * accrueCommissions() and the payout settlement transition; nothing on this
   * page describes a rate schedule the platform does not operate.
   *
   * It is a <details> disclosure rather than six always-open cards. This is the
   * page a supplier opens once to understand the model and thereafter to read a
   * figure; six paragraphs of correct fine print sitting permanently above the
   * ledger is how the ledger stops being found.
   */
  const facts: { term: string; detail: React.ReactNode }[] = [
    {
      term: t("facts.rate"),
      detail: t("factBodies.rate", { rate: formatRate(accountRate), platform: platformName() }),
    },
    { term: t("facts.base"), detail: t("factBodies.base") },
    { term: t("facts.when"), detail: t("factBodies.when") },
    { term: t("facts.snapshot"), detail: t("factBodies.snapshot") },
    { term: t("facts.refunds"), detail: t("factBodies.refunds") },
    {
      term: t("facts.settlement"),
      detail: (
        <>
          {t("factBodies.settlement")}{" "}
          <Link
            href="/payouts"
            className="u-focus rounded-nested font-medium text-primary-ink underline underline-offset-2"
          >
            {t("payouts")}
          </Link>
        </>
      ),
    },
  ];

  const settlementView = (settled: number, rows: number): { label: string; tone: PillTone } =>
    settled === rows
      ? { label: t("settled"), tone: "success" }
      : settled === 0
        ? { label: t("notSettled"), tone: "primary" }
        : {
            label: t("settledOf", { settled: String(settled), rows: String(rows) }),
            tone: "warning",
          };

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
          description={t("description", { platform: platformName() })}
          dateline={t("dateline")}
        />

        {/* THE RATE LEADS. It is the one number that governs every other figure
            on the page, so it is the only one at section rank; the three money
            totals qualify it. Four identically-weighted tiles — which is what
            this was — is a grid with no answer to "what am I looking at". */}
        <CellGrid cols={{ base: 2, lg: 4 }}>
          <Stat
            label={t("rate")}
            value={formatRate(accountRate)}
            rank="section"
            icon={Percent}
            chip="neutral"
            note={t("rateNote")}
          />
          <Stat
            label={t("ytd")}
            value={linesFor((t) => t.netYtd)}
            icon={CreditCard}
            note={t("ytdNote", { date: formatCalendarDate(yearStart, locale) })}
          />
          <Stat
            label={t("lifetime")}
            value={linesFor((t) => t.netLifetime)}
            icon={Receipt}
            note={t("lifetimeNote", { rows: String(ledger.length) })}
          />
          <Stat
            label={t("unsettled")}
            value={linesFor((t) => t.unsettled)}
            icon={Clock}
            chip={unsettledRows > 0 ? "warning" : "neutral"}
            note={t("unsettledNote", { rows: String(unsettledRows) })}
            href="/payouts"
            linkComponent={Link}
            className="focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          />
        </CellGrid>

        {/* JS-free disclosure: <details>/<summary>, so this needs no client
            component at all, and the chevron is drawn from two rotated borders —
            nothing to mirror in Arabic. */}
        <Surface rung={1} as="details" className="u-facet px-4">
          <summary className="u-focus">
            <span className="min-w-0">
              <Eyebrow as="span" className="block">
                {t("reference")}
              </Eyebrow>
              <span className="u-ui font-medium text-ink-1">{t("how")}</span>
            </span>
            <span className="u-facet__chev" aria-hidden="true" />
          </summary>

          <dl className="grid gap-x-6 gap-y-3 border-t border-hairline pb-4 pt-3 sm:grid-cols-2">
            {facts.map((fact) => (
              <div key={fact.term} className="min-w-0">
                <dt className="u-ui font-medium text-ink-1">{fact.term}</dt>
                <dd className="u-meta mt-0.5 max-w-prose text-ink-2">{fact.detail}</dd>
              </div>
            ))}
          </dl>
          <Dateline className="border-t border-hairline pb-4 pt-3">
            {t("tierNote", { tier: seller.tier })}
          </Dateline>
        </Surface>

        {ledger.length === 0 ? (
          <EmptyState
            variant="certificate"
            glyph={<Receipt />}
            eyebrow={t("emptyEyebrow")}
            headline={t("emptyHeadline")}
            body={t("emptyBody", { rate: formatRate(accountRate) })}
            action={
              <Button variant="secondary" size="sm" asChild>
                <Link href="/orders">{t("openOrders")}</Link>
              </Button>
            }
          />
        ) : (
          <>
            <LedgerTable
              title={t("byMonth")}
              dateline={t("byMonthDateline")}
              rows={monthRows}
              getRowKey={(month) => month.key}
              density="compact"
              columns={[
                {
                  key: "period",
                  label: t("period"),
                  render: (month) => (
                    <span className="whitespace-nowrap font-medium text-ink-1">
                      {month.period}
                      {multiCurrency && (
                        <span className="u-meta ms-1.5 text-ink-3">{month.currency}</span>
                      )}
                    </span>
                  ),
                },
                { key: "rows", label: t("records"), numeric: true, hideOnMobile: true },
                {
                  key: "rates",
                  label: t("rates"),
                  hideOnMobile: true,
                  render: (month) =>
                    month.rates.size === 0 ? (
                      <span className="text-ink-3">—</span>
                    ) : (
                      <span className="fig whitespace-nowrap text-ink-2">
                        {[...month.rates].sort().join(", ")}
                      </span>
                    ),
                },
                {
                  key: "charged",
                  label: t("charged"),
                  numeric: true,
                  render: (month) => (
                    <span className="text-ink-2">{money(month.charged, month.currency)}</span>
                  ),
                },
                {
                  key: "reversed",
                  label: t("reversals"),
                  numeric: true,
                  hideOnMobile: true,
                  render: (month) =>
                    month.reversed.isZero() ? (
                      <span className="text-ink-3">—</span>
                    ) : (
                      // A credit back to the seller. success ink, not a green
                      // wash: the sign is already carried by the leading plus.
                      <span className="text-success-ink">
                        +{money(month.reversed, month.currency)}
                      </span>
                    ),
                },
                {
                  key: "net",
                  label: t("net"),
                  numeric: true,
                  render: (month) => {
                    const net = month.charged.sub(month.reversed);
                    return (
                      <span
                        className={
                          net.isNegative()
                            ? "font-medium text-success-ink"
                            : "font-medium text-ink-1"
                        }
                      >
                        {money(net, month.currency)}
                      </span>
                    );
                  },
                },
                {
                  key: "settlement",
                  label: t("settlement"),
                  align: "end",
                  render: (month) => {
                    const view = settlementView(month.settledRows, month.rows);
                    return <StatusPill tone={view.tone}>{view.label}</StatusPill>;
                  },
                },
              ]}
              empty={
                <EmptyState
                  eyebrow={t("emptyEyebrow")}
                  headline={t("noMonthHeadline")}
                  body={t("noMonthBody")}
                />
              }
            />

            <LedgerTable
              title={t("recordsTitle")}
              dateline={t("recordsDateline")}
              rows={recent}
              getRowKey={(record) => record.id}
              density="compact"
              footer={
                recent.length === ledger.length
                  ? t("allRecords", { rows: String(ledger.length) })
                  : t("recentRecords", {
                      shown: String(recent.length),
                      rows: String(ledger.length),
                    })
              }
              columns={[
                {
                  key: "createdAt",
                  label: t("date"),
                  render: (record) => (
                    <span className="u-meta whitespace-nowrap text-ink-2">
                      {formatCalendarDate(record.createdAt, locale)}
                    </span>
                  ),
                },
                {
                  key: "order",
                  label: t("order"),
                  render: (record) => (
                    <span className="u-mono text-meta text-ink-2">{record.order.orderNumber}</span>
                  ),
                },
                {
                  key: "type",
                  label: t("type"),
                  render: (record) =>
                    record.amount.isNegative() ? (
                      <StatusPill tone="success">{t("refundReversal")}</StatusPill>
                    ) : (
                      <StatusPill tone="neutral">{t("commission")}</StatusPill>
                    ),
                },
                {
                  key: "basis",
                  label: t("basis"),
                  numeric: true,
                  hideOnMobile: true,
                  render: (record) => {
                    // The accrual basis, recomputed from the order lines
                    // themselves: line total minus line VAT, exactly what
                    // accrueCommissions() multiplies by the snapshot rate. A
                    // reversal is not a charge on those lines, so no basis is
                    // shown for it.
                    if (record.amount.isNegative() || record.order.items.length === 0) {
                      return <span className="text-ink-3">—</span>;
                    }
                    const basis = record.order.items.reduce(
                      (sum, item) => sum.add(item.total.sub(item.vatAmount)),
                      ZERO,
                    );
                    return <span className="text-ink-2">{money(basis, record.currency)}</span>;
                  },
                },
                {
                  key: "rate",
                  label: t("rateCharged"),
                  numeric: true,
                  hideOnMobile: true,
                  render: (record) => <span className="text-ink-2">{formatRate(record.rate)}</span>,
                },
                {
                  key: "amount",
                  label: t("commission"),
                  numeric: true,
                  render: (record) => (
                    <span
                      className={
                        record.amount.isNegative()
                          ? "font-medium text-success-ink"
                          : "font-medium text-ink-1"
                      }
                    >
                      {money(record.amount, record.currency)}
                    </span>
                  ),
                },
                {
                  key: "settledAt",
                  label: t("settledLabel"),
                  align: "end",
                  render: (record) =>
                    record.settledAt ? (
                      <span className="u-meta whitespace-nowrap text-ink-2">
                        {formatCalendarDate(record.settledAt, locale)}
                      </span>
                    ) : (
                      <span className="u-meta text-ink-3">{t("notYet")}</span>
                    ),
                },
              ]}
              empty={
                <EmptyState
                  eyebrow={t("emptyEyebrow")}
                  headline={t("noRecordsHeadline")}
                  body={t("noRecordsBody")}
                />
              }
            />
          </>
        )}
      </div>
    </SellerLayout>
  );
}
