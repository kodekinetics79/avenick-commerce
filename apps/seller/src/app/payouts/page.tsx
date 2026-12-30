import Link from "next/link";
import { format } from "date-fns";
import { getLocale, getTranslations } from "next-intl/server";
import { requireSellerPermission } from "@/lib/auth";
import { formatMoney } from "@/lib/localized-money";
import { formatCalendarDate } from "@/lib/localized-date";
import { sellerNavigationAllows } from "@/lib/seller-permissions";
import {
  committedReceivableWhere,
  db,
  getSellerPayoutLines,
  getSellerPayoutStatements,
  SELLER_PAYOUT_LINES_PER_PAGE,
  SELLER_PAYOUTS_PER_PAGE,
} from "@avenick/database";
import { SellerLayout } from "@/components/layout/seller-layout";
import {
  PageHeader,
  CellGrid,
  Stat,
  Num,
  Eyebrow,
  Dateline,
  LedgerTable,
  EmptyState,
  StatusPill,
  Button,
  Surface,
  Divider,
  type PillTone,
} from "@avenick/ui";
import { ChevronRight, Wallet } from "lucide-react";

// generateMetadata rather than a static object: a document title is a
// user-visible string, and a literal here read English at an Arabic desk.
export async function generateMetadata() {
  const t = await getTranslations("sellerOps");
  return { title: t("payouts.metaTitle") };
}

/**
 * PayoutStatus, mapped to the tone vocabulary the rest of the portal uses. The
 * label half lives at sellerOps.payouts.status.<ENUM>: this is module scope and
 * has no translator in it, and a label a seller reads has to be able to be
 * Arabic. The enum keys stay exactly as the schema writes them.
 */
const PAYOUT_STATUS_TONE: Record<string, PillTone> = {
  PENDING: "neutral",
  PROCESSING: "primary",
  PAID: "success",
  FAILED: "danger",
};

/** A page number from the URL, held inside the pages that exist. */
const clampPage = (value: string | undefined, pageCount: number) =>
  Math.min(pageCount, Math.max(1, Math.floor(Number(value)) || 1));

/** The history page, the opened payout and the page of its orders, as a URL. */
function payoutsHref(page: number, payout?: string, lines = 1) {
  const query = new URLSearchParams();
  if (page > 1) query.set("page", String(page));
  if (payout) query.set("payout", payout);
  if (lines > 1) query.set("lines", String(lines));
  return query.size ? `/payouts?${query}` : "/payouts";
}

/** Previous and next, as links, so a page of figures has an address. */
function PageLinks({ label, previous, next, position, previousLabel, nextLabel }: {
  label: string;
  previous: string | null;
  next: string | null;
  position: string;
  previousLabel: string;
  nextLabel: string;
}) {
  return (
    <nav aria-label={label} className="flex items-center justify-between gap-4">
      <div>
        {previous && (
          <Button variant="secondary" size="sm" asChild>
            <Link href={previous}>{previousLabel}</Link>
          </Button>
        )}
      </div>
      <p className="u-meta text-ink-2">{position}</p>
      <div>
        {next && (
          <Button variant="secondary" size="sm" asChild>
            <Link href={next}>{nextLabel}</Link>
          </Button>
        )}
      </div>
    </nav>
  );
}

/**
 * One figure per currency held, each carrying its own code. The old version
 * stacked `text-xl font-bold` lines in orange, green and red — three raw hues
 * carrying no information the label did not already carry, and no dark value at
 * all. A currency total is a figure, so it is rendered as one: tabular, ranked,
 * and never animated.
 *
 * A seller holding a single currency gets section rank, because that is the
 * common case and it deserves the room. A seller holding several drops to inline
 * rank so the lines stay a readable list rather than a wall of large numerals.
 */
function MoneyLines({ totals, currencies, locale }: { totals: Record<string, number>; currencies: string[]; locale: string }) {
  if (currencies.length === 0) return <Num value="—" rank="section" />;
  return (
    <div className="space-y-0.5">
      {currencies.map((c) => (
        <div key={c}>
          {/* flex-wrap, because CellGrid is a single clipping panel: a
              section-rank figure like "AED 1,234,567.89" is wider than a quarter
              of the grid, and a silently cropped financial figure is worse than
              a code that wraps onto its own line. */}
          <Num
            className="flex-wrap"
            value={formatMoney(totals[c] ?? 0, c, locale)}
            rank={currencies.length === 1 ? "section" : "inline"}
          />
        </div>
      ))}
    </div>
  );
}

export default async function PayoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; payout?: string; lines?: string }>;
}) {
  const t = await getTranslations("sellerOps");
  const locale = await getLocale();
  const money = (amount: number, code: string, sign: "" | "+" | "−" = "") => formatMoney(amount, code, locale, sign);
  const { seller, membership } = await requireSellerPermission("finance.view");
  // The order page's own gate: finance.view alone lands on /forbidden there.
  const canOpenOrders = sellerNavigationAllows(membership.permissions, ["orders.view", "orders.fulfill"]);

  // The history is listed a page at a time, so the totals and the count are
  // read over every payout rather than summed from the page.
  const [history, receivables] = await Promise.all([
    db.sellerPayout.groupBy({
      by: ["currency", "status"],
      where: { sellerId: seller.id },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    db.sellerFinancialAdjustment.groupBy({
      by: ["currency"],
      // The same debts the next settlement run will deduct.
      where: committedReceivableWhere(seller.id),
      _sum: { amount: true },
      _count: { _all: true },
    }),
  ]);

  const payoutCount = history.reduce((n, r) => n + r._count._all, 0);
  const pageCount = Math.max(1, Math.ceil(payoutCount / SELLER_PAYOUTS_PER_PAGE));
  const params = await searchParams;
  const page = clampPage(params.page, pageCount);
  const payouts = await getSellerPayoutStatements(seller.id, page);

  // Only the opened payout's orders are read. The id comes from the URL, so it
  // opens nothing unless it is one of the payouts listed for this seller.
  const opened = payouts.find((p) => p.id === params.payout && p.lineCount > 0);
  const linePageCount = opened ? Math.ceil(opened.lineCount / SELLER_PAYOUT_LINES_PER_PAGE) : 1;
  const linePage = clampPage(params.lines, linePageCount);
  const openedLines = opened ? await getSellerPayoutLines(seller.id, opened.id, linePage) : [];

  // Payouts and adjustments carry their own currency, and a GCC seller can
  // legitimately hold AED and SAR payouts side by side. Summing Number(amount)
  // across rows and labelling the result "AED" (what this page used to do)
  // reported a figure that existed in no ledger. Everything here is grouped by
  // currency and rendered one line per currency instead.
  type Totals = Record<string, number>;
  const sumBy = (rows: typeof history): Totals =>
    rows.reduce<Totals>((acc, r) => ({ ...acc, [r.currency]: (acc[r.currency] ?? 0) + Number(r._sum.amount) }), {});
  const pendingByCurrency = sumBy(history.filter((r) => ["PENDING", "PROCESSING", "FAILED"].includes(r.status)));
  const paidByCurrency = sumBy(history.filter((r) => r.status === "PAID"));
  const receivableByCurrency: Totals = Object.fromEntries(
    receivables.map((r) => [r.currency, Math.abs(Number(r._sum.amount ?? 0))]),
  );
  const openAdjustments = receivables.reduce((n, r) => n + r._count._all, 0);
  const currencies = Array.from(
    new Set([...Object.keys(pendingByCurrency), ...Object.keys(paidByCurrency), ...Object.keys(receivableByCurrency)]),
  ).sort();

  // A status nobody has named yet is still a fact about the payout, so an
  // unmapped enum is shown as it reads rather than dropped or relabelled.
  const payoutStatus = (status: string) => ({
    label: t.has(`payouts.status.${status}`) ? t(`payouts.status.${status}`) : status.replace(/_/g, " "),
    tone: PAYOUT_STATUS_TONE[status] ?? ("neutral" as PillTone),
  });

  return (
    <SellerLayout sellerName={seller.businessNameEn} tier={seller.tier} permissions={membership.permissions}>
      <div className="space-y-block">
        <PageHeader
          eyebrow={t("payouts.eyebrow")}
          title={t("payouts.title")}
          description={t("payouts.description")}
          // LAW E, and the single most important sentence on this page: every
          // figure below is reported in the currency it was recorded in. There is
          // no combined total anywhere on this screen, on purpose.
          dateline={t("payouts.dateline")}
        />

        <p className="u-body text-ink-2">{t("payouts.discountNotice")}</p>

        <CellGrid cols={{ base: 1, sm: 2, lg: 4 }}>
          <div>
            <Eyebrow>{t("payouts.pending.label")}</Eyebrow>
            <div className="mt-1.5">
              <MoneyLines totals={pendingByCurrency} currencies={currencies} locale={locale} />
            </div>
            <Dateline className="mt-1">{t("payouts.pending.dateline")}</Dateline>
          </div>

          <div>
            <Eyebrow>{t("payouts.paid.label")}</Eyebrow>
            <div className="mt-1.5">
              <MoneyLines totals={paidByCurrency} currencies={currencies} locale={locale} />
            </div>
            <Dateline className="mt-1">{t("payouts.paid.dateline")}</Dateline>
          </div>

          <Stat
            label={t("payouts.commission.label")}
            value={Number(seller.commissionRate)}
            unit="%"
            rank="section"
            dateline={t("payouts.commission.dateline")}
          />

          <div>
            <Eyebrow>{t("payouts.receivable.label")}</Eyebrow>
            <div className="mt-1.5">
              <MoneyLines totals={receivableByCurrency} currencies={currencies} locale={locale} />
            </div>
            <p className="u-meta mt-1 text-ink-2">
              {/* `count` picks the plural form; `n` is the same figure as a
                  STRING, because a bare number renders in the locale's own
                  numeral system and every figure in this product is Western. */}
              {t("payouts.receivable.openAdjustments", { count: openAdjustments, n: String(openAdjustments) })}
            </p>
            {currencies.length > 0 && (
              <>
                {/* Not a Dateline. A dateline is a citation — it says where a
                    figure came from — and setting money in the serif-italic
                    provenance voice both misuses it and drops the tabular
                    figures that let a column of currency be compared. The net
                    position is a figure, so it is rendered as one. */}
                <p className="u-meta mt-1 text-ink-2">
                  {t("payouts.receivable.netPosition")}{" "}
                  {currencies.map((c, i) => (
                    <span key={c}>
                      {i > 0 ? " · " : ""}
                      <span className="fig font-medium text-ink-1">
                        {money((pendingByCurrency[c] ?? 0) - (receivableByCurrency[c] ?? 0), c)}
                      </span>
                    </span>
                  ))}
                </p>
                <Dateline className="mt-1">{t("payouts.receivable.netDateline")}</Dateline>
              </>
            )}
          </div>
        </CellGrid>

        <LedgerTable
          title={t("payouts.history.title")}
          dateline={t("payouts.history.dateline")}
          rows={payouts}
          getRowKey={(p) => p.id}
          density="compact"
          stickyHead
          footer={t("payouts.history.footer", { count: payoutCount, n: String(payoutCount) })}
          columns={[
            {
              key: "period",
              label: t("payouts.history.col.period"),
              // Two <time> elements rather than one wrapping the whole range:
              // a single dateTime of periodFrom would tell a machine the cell is
              // one day when the text on screen says it is a period.
              render: (p) => (
                <span className="whitespace-nowrap">
                  <time dateTime={p.periodFrom.toISOString()}>{format(p.periodFrom, "MMM d")}</time>
                  {" – "}
                  <time dateTime={p.periodTo.toISOString()}>{format(p.periodTo, "MMM d, yyyy")}</time>
                </span>
              ),
            },
            {
              key: "gross",
              label: t("payouts.history.col.gross"),
              numeric: true,
              render: (p) => {
                if (p.lineCount === 0) return <span className="text-ink-3">—</span>;
                return <span className="text-ink-2">{money(Number(p.gross), p.currency)}</span>;
              },
            },
            {
              key: "commission",
              label: t("payouts.history.col.commission"),
              numeric: true,
              hideOnMobile: true,
              render: (p) => {
                if (p.lineCount === 0) return <span className="text-ink-3">—</span>;
                // A true minus sign rather than a hyphen, and the metadata ink
                // rather than red: a commission deduction is the agreed terms
                // working, not an error state, and colour in this portal means
                // state.
                return <span className="text-ink-2">{money(Number(p.commission), p.currency, "−")}</span>;
              },
            },
            {
              key: "net",
              label: t("payouts.history.col.net"),
              numeric: true,
              render: (p) => {
                // The one figure a seller opens this page for, so it is the one
                // figure in the row carrying full ink and weight. It is what the
                // payout pays, which a deducted refund debt puts below the lines.
                const deducted = Number(p.receivableDeducted);
                return (
                  <>
                    <span className="font-medium text-ink-1">{money(Number(p.amount), p.currency)}</span>
                    {deducted > 0 && (
                      <span className="u-meta block text-ink-3">
                        {t("payouts.history.deducted", { amount: money(deducted, p.currency) })}
                      </span>
                    )}
                  </>
                );
              },
            },
            {
              key: "status",
              label: t("payouts.history.col.status"),
              render: (p) => {
                const view = payoutStatus(p.status);
                return <StatusPill tone={view.tone} dot>{view.label}</StatusPill>;
              },
            },
            {
              key: "reference",
              label: t("payouts.history.col.reference"),
              hideOnMobile: true,
              // Mono is for identifiers — a bank reference is one. Money above
              // is not, which is why none of the figure columns use it.
              render: (p) => <span className="u-mono text-ink-3">{p.reference ?? "—"}</span>,
            },
            {
              key: "processedAt",
              label: t("payouts.history.col.processed"),
              hideOnMobile: true,
              render: (p) =>
                p.processedAt ? (
                  <time dateTime={p.processedAt.toISOString()} className="text-ink-3">
                    {format(p.processedAt, "MMM d, yyyy")}
                  </time>
                ) : (
                  <span className="text-ink-3">—</span>
                ),
            },
          ]}
          empty={
            <EmptyState
              eyebrow={t("payouts.history.empty.eyebrow")}
              headline={t("payouts.history.empty.headline")}
              // A currency-neutral mark. The old page used a dollar sign on a
              // GCC marketplace that settles in AED, SAR, QAR, KWD, BHD and OMR.
              icon={<Wallet className="h-3.5 w-3.5" aria-hidden="true" />}
              body={t("payouts.history.empty.body")}
              action={
                <Button variant="secondary" size="sm" asChild>
                  <Link href="/orders">{t("payouts.history.empty.action")}</Link>
                </Button>
              }
            />
          }
        />

        {pageCount > 1 && (
          <PageLinks
            label={t("payouts.pagination.label")}
            previous={page > 1 ? payoutsHref(page - 1) : null}
            next={page < pageCount ? payoutsHref(page + 1) : null}
            position={t("payouts.pagination.page", { page: String(page), pages: String(pageCount) })}
            previousLabel={t("payouts.pagination.previous")}
            nextLabel={t("payouts.pagination.next")}
          />
        )}

        {payouts.some((p) => p.lineCount > 0) && (
          <section aria-labelledby="payout-orders" className="space-y-2">
            <div>
              <h2 id="payout-orders" className="u-h3 text-ink-1">{t("payouts.orders.title")}</h2>
              <Dateline className="mt-0.5">{t("payouts.orders.dateline")}</Dateline>
            </div>
            {payouts.filter((p) => p.lineCount > 0).map((p) => {
              const deducted = Number(p.receivableDeducted);
              const difference = Number(p.difference);
              const period = `${formatCalendarDate(p.periodFrom, locale)} – ${formatCalendarDate(p.periodTo, locale)}`;
              const open = p.id === opened?.id;
              const regionId = `payout-lines-${p.id}`;
              return (
                // data-clips-focus: the clipped surface would cut off an outward focus ring.
                <Surface key={p.id} rung={1} className="overflow-hidden" data-clips-focus="">
                  <h3>
                    {/* A disclosure whose content is fetched when asked for. scroll={false}
                        keeps the reader, and the focus, on the row just opened. */}
                    <Link
                      href={open ? payoutsHref(page) : payoutsHref(page, p.id)}
                      scroll={false}
                      aria-expanded={open}
                      aria-controls={open ? regionId : undefined}
                      className="flex items-center gap-2 px-4 py-3 text-ui text-ink-1"
                    >
                      <ChevronRight
                        className={open ? "h-3.5 w-3.5 shrink-0 rotate-90" : "h-3.5 w-3.5 shrink-0 rtl:rotate-180"}
                        aria-hidden="true"
                      />
                      <span>
                        <span className="font-medium">{period}</span>
                        {" · "}
                        <span className="fig">{money(Number(p.amount), p.currency)}</span>
                        {" · "}
                        {payoutStatus(p.status).label}
                      </span>
                    </Link>
                  </h3>
                  {open && (
                    <div id={regionId}>
                      <LedgerTable
                        title={t("payouts.orders.tableTitle", { period })}
                        rows={openedLines}
                        getRowKey={(line) => line.orderId}
                        density="compact"
                        columns={[
                          {
                            key: "orderNumber",
                            label: t("payouts.orders.col.order"),
                            render: (line) =>
                              canOpenOrders ? (
                                <Link href={`/orders/${line.orderId}`} className="u-mono underline">
                                  {line.orderNumber}
                                </Link>
                              ) : (
                                <span className="u-mono">{line.orderNumber}</span>
                              ),
                          },
                          {
                            key: "discount",
                            label: t("payouts.orders.col.discount"),
                            numeric: true,
                            render: (line) =>
                              line.discount === null
                                ? <span className="text-ink-3">—</span>
                                : money(Number(line.discount), p.currency),
                          },
                          {
                            key: "gross",
                            label: t("payouts.orders.col.gross"),
                            numeric: true,
                            render: (line) => money(Number(line.gross), p.currency),
                          },
                          {
                            key: "commission",
                            label: t("payouts.orders.col.commission"),
                            numeric: true,
                            render: (line) => money(Number(line.commission), p.currency, "−"),
                          },
                          {
                            key: "net",
                            label: t("payouts.orders.col.net"),
                            numeric: true,
                            render: (line) => money(Number(line.net), p.currency),
                          },
                        ]}
                        empty={null}
                      />
                      {linePageCount > 1 && (
                        <div className="px-4 py-3">
                          <PageLinks
                            label={t("payouts.orders.pages")}
                            previous={linePage > 1 ? payoutsHref(page, p.id, linePage - 1) : null}
                            next={linePage < linePageCount ? payoutsHref(page, p.id, linePage + 1) : null}
                            position={t("payouts.pagination.page", { page: String(linePage), pages: String(linePageCount) })}
                            previousLabel={t("payouts.pagination.previous")}
                            nextLabel={t("payouts.pagination.next")}
                          />
                        </div>
                      )}
                      <Divider tone="strong" />
                      {/* The net of all the payout's orders, then whatever separates it from what is paid. */}
                      <dl className="ms-auto w-full max-w-sm space-y-1 px-4 py-3">
                        {[
                          {
                            label: t(linePageCount > 1 ? "payouts.orders.linesNetAll" : "payouts.orders.linesNet"),
                            value: money(Number(p.linesNet), p.currency),
                          },
                          ...(deducted > 0
                            ? [{ label: t("payouts.orders.deduction"), value: money(deducted, p.currency, "−") }]
                            : []),
                          ...(difference !== 0
                            ? [{
                                label: t(difference > 0 ? "payouts.orders.uncoveredRefund" : "payouts.orders.otherDifference"),
                                value: money(Math.abs(difference), p.currency, difference > 0 ? "+" : "−"),
                              }]
                            : []),
                          { label: t("payouts.orders.amount"), value: money(Number(p.amount), p.currency) },
                        ].map((row) => (
                          <div key={row.label} className="flex items-baseline justify-between gap-4">
                            <dt><Eyebrow as="span">{row.label}</Eyebrow></dt>
                            <dd className="fig text-ui text-ink-1">{row.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                </Surface>
              );
            })}
          </section>
        )}
      </div>
    </SellerLayout>
  );
}
