import { getLocale, getTranslations } from "next-intl/server";
import { normalizeSearchParams } from "@/lib/query-params";
import { requireAdminSession } from "@/lib/auth";
import { AdminLayout } from "@/components/layout/admin-layout";
import { getAdminRFQs, RFQStatus } from "@avenick/database";
import { formatCurrency } from "@avenick/utils";
import { FilterTabs, Pager, ConsoleSearch, queryHref } from "@/components/console/chrome";
import { FileQuestion, MessageSquare } from "lucide-react";

import Link from "next/link";
import {
  Button,
  CellGrid,
  EmptyState,
  LedgerTable,
  PageHeader,
  Stat,
  StatusPill,
  type PillTone,
} from "@avenick/ui";

export async function generateMetadata() { const tr = await getTranslations("adminRfqs"); return { title: tr("title") }; }
export const dynamic = "force-dynamic";

const STATUS_CONFIG: Record<RFQStatus, { label: string; tone: PillTone }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  SUBMITTED: { label: "Submitted", tone: "accent" },
  UNDER_REVIEW: { label: "Under review", tone: "accent" },
  QUOTED: { label: "Quoted", tone: "warning" },
  NEGOTIATING: { label: "Negotiating", tone: "warning" },
  ACCEPTED: { label: "Accepted", tone: "success" },
  REJECTED: { label: "Rejected", tone: "danger" },
  EXPIRED: { label: "Expired", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

/** The filters an operator actually works, in the order a request moves through them. */
const FILTERS: RFQStatus[] = [
  "SUBMITTED",
  "UNDER_REVIEW",
  "QUOTED",
  "NEGOTIATING",
  "ACCEPTED",
  "REJECTED",
];

interface PageProps {
  searchParams: Promise<{ status?: string; search?: string; page?: string }>;
}

type Rfq = Awaited<ReturnType<typeof getAdminRFQs>>["rfqs"][number];

export default async function RFQsPage(props: PageProps) {
  const searchParams = normalizeSearchParams(await props.searchParams);
  await requireAdminSession();
  const tr = await getTranslations("adminRfqs");
  const locale = await getLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });

  const page = Math.max(1, parseInt(searchParams.page ?? "1", 10) || 1);
  const limit = 25;
  const status = Object.values(RFQStatus).includes(searchParams.status as RFQStatus)
    ? (searchParams.status as RFQStatus)
    : undefined;
  const search = searchParams.search?.trim() || undefined;

  const { rfqs, total, statusCounts } = await getAdminRFQs({ page, limit, status, search });
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const countFor = (statuses: RFQStatus[]) =>
    statusCounts.filter((c) => statuses.includes(c.status)).reduce((s, c) => s + c._count._all, 0);
  const allCount = statusCounts.reduce((s, c) => s + c._count._all, 0);
  const href = (next: Record<string, string | undefined>) => queryHref("/rfqs", searchParams, next);
  const filtered = Boolean(search || status);

  const open = countFor(["SUBMITTED", "UNDER_REVIEW"]);

  return (
    <AdminLayout>
      <div className="space-y-block">
        <PageHeader
          eyebrow={tr("B2B_trade")}
          title={tr("Requests_for_quote")}
          description={tr("Every_request_a_buyer_has_raised_live_from_the_RFQ_workflow")}
          dateline={tr("Counts_in_the_band_below_are_of_the_whole_register_by_status_the_table_shows_one_page_of_i")}
        />

        <CellGrid cols={{ base: 2, lg: 4 }} density="compact">
          <Stat
            label={tr("Awaiting_a_supplier")}
            value={open}
            icon={FileQuestion}
            chip={open > 0 ? "warning" : "neutral"}
            note={tr("Submitted_or_under_review")}
            href={href({ status: RFQStatus.SUBMITTED })}
            linkComponent={Link}
          />
          <Stat
            label={tr("Quoted_or_negotiating")}
            value={countFor(["QUOTED", "NEGOTIATING"])}
            icon={FileQuestion}
          />
          <Stat label={tr("Accepted")} value={countFor(["ACCEPTED"])} icon={FileQuestion} />
          <Stat
            label={tr("Rejected_or_expired")}
            value={countFor(["REJECTED", "EXPIRED"])}
            icon={FileQuestion}
          />
        </CellGrid>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <FilterTabs
            label={tr("Filter_requests_by_status")}
            tabs={[
              { href: href({ status: undefined }), label: tr("All"), count: allCount, active: !status },
              ...FILTERS.map((s) => ({
                href: href({ status: s }),
                label: tr(`status.${s}`),
                count: countFor([s]),
                active: status === s,
              })),
            ]}
          />
          <ConsoleSearch
            action="/rfqs"
            label={tr("Search_requests_by_number_or_company")}
            placeholder={tr("RFQ_number_or_company")}
            defaultValue={search}
            preserve={{ status }}
            clearHref={href({ search: undefined })}
          />
        </div>

        <LedgerTable<Rfq>
          rows={rfqs}
          getRowKey={(r) => r.id}
          stickyHead
          columns={[
            {
              key: "rfq",
              label: tr("Request"),
              width: "160px",
              render: (r) => (
                <>
                  <span className="u-mono block truncate text-ink-1">{r.rfqNumber}</span>
                  {r._count.messages > 0 && (
                    <span className="u-meta inline-flex items-center gap-1 text-ink-3">
                      <MessageSquare className="h-3 w-3" aria-hidden="true" />
                      <span className="fig">{r._count.messages}</span> {tr("messages")}
                    </span>
                  )}
                </>
              ),
            },
            {
              key: "buyer",
              label: tr("Buyer"),
              render: (r) => (
                <>
                  <span className="block truncate text-ink-1">
                    {r.company?.nameEn ?? tr("Individual_buyer")}
                  </span>
                  {r.buyer && (
                    <span className="u-meta block truncate text-ink-3">{r.buyer.email}</span>
                  )}
                </>
              ),
            },
            {
              key: "items",
              label: tr("Lines"),
              hideOnMobile: true,
              render: (r) => {
                const shown = r.items
                  .slice(0, 2)
                  .map((i) => `${i.quantity}× ${i.nameEn}`)
                  .join(", ");
                return (
                  <>
                    <span className="block truncate text-ink-2">
                      {shown || tr("No_lines_recorded")}
                    </span>
                    {r.items.length > 2 && (
                      <span className="u-meta block text-ink-3">{tr("more", { count: r.items.length - 2 })}</span>
                    )}
                  </>
                );
              },
            },
            {
              key: "seller",
              label: tr("Supplier"),
              hideOnMobile: true,
              width: "168px",
              render: (r) =>
                r.invitations.length > 0 ? (
                  <span className="text-ink-2">{tr("invited", { count: r.invitations.length })}</span>
                ) : r.seller ? (
                  <span className="block truncate text-ink-2">{r.seller.businessNameEn}</span>
                ) : (
                  // tr("Unassigned") is a state a person acts on, so it carries a
                  // mark rather than sitting in the same grey as a supplier name.
                  <StatusPill tone="warning">{tr("Unassigned")}</StatusPill>
                ),
            },
            {
              key: "quoted",
              label: tr("Quoted"),
              numeric: true,
              width: "136px",
              render: (r) =>
                r.quotes.length > 0 ? (
                  <Link className="u-focus underline" href={`/quotes?search=${encodeURIComponent(r.rfqNumber)}`}>
                    {tr("responses", { count: r.quotes.length })}
                  </Link>
                ) : r.totalQuoted ? (
                  formatCurrency(Number(r.totalQuoted), r.currency as never)
                ) : (
                  <span className="u-meta text-ink-3">{tr("Not_quoted")}</span>
                ),
            },
            {
              key: "status",
              label: tr("Status"),
              width: "132px",
              render: (r) => (
                <StatusPill
                  tone={STATUS_CONFIG[r.status].tone}
                  dot={r.status === "SUBMITTED" || r.status === "UNDER_REVIEW"}
                >
                  {tr(`status.${r.status}`)}
                </StatusPill>
              ),
            },
            {
              key: "requiredBy",
              label: tr("Required_by"),
              hideOnMobile: true,
              align: "end",
              width: "112px",
              render: (r) =>
                r.requiredBy ? (
                  <span className="tnum text-ink-2">{date.format(r.requiredBy)}</span>
                ) : (
                  <span className="u-meta text-ink-3">{tr("No_date")}</span>
                ),
            },
          ]}
          footer={
            <Pager
              page={page}
              totalPages={totalPages}
              hrefFor={(p) => href({ page: String(p), search, status })}
              summary={tr("summary", { count: total, filtered: filtered ? "yes" : "no" })}
            />
          }
          empty={
            filtered ? (
              <EmptyState
                eyebrow={tr("No_match")}
                headline={tr("No_request_matches_the_filters_currently_applied")}
                body={tr("Clearing_the_search_or_the_status_filter_returns_the_full_register")}
                action={
                  <Button variant="secondary" size="sm" asChild>
                    <Link href="/rfqs">{tr("Clear_the_filters")}</Link>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                variant="certificate"
                glyph={<FileQuestion />}
                eyebrow={tr("Nothing_requested")}
                headline={tr("No_buyer_has_raised_a_request_for_quote_yet")}
                body={tr("A_request_appears_here_the_moment_a_company_submits_one_from_the_buyer_suite_and_stays_thr")}
                action={
                  <Button variant="secondary" size="sm" asChild>
                    <Link href="/companies">{tr("Review_buyer_companies")}</Link>
                  </Button>
                }
              />
            )
          }
        />
      </div>
    </AdminLayout>
  );
}
