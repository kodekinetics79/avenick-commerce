import { getLocale, getTranslations } from "next-intl/server";
import { normalizeSearchParams } from "@/lib/query-params";
import { requireAdminSession } from "@/lib/auth";
import { AdminLayout } from "@/components/layout/admin-layout";
import { getAdminCompanies, CompanyStatus } from "@avenick/database";
import { CompanyStatusActions } from "./company-actions";
import { CompanyCreateForm } from "./company-create-form";
import { FilterTabs, Pager, ConsoleSearch, queryHref } from "@/components/console/chrome";
import { Building2, Users, ShoppingCart, FileText } from "lucide-react";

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

export async function generateMetadata() { const tr = await getTranslations("adminCompanies"); return { title: tr("title") }; }
export const dynamic = "force-dynamic";

/*
 * Exhaustive over CompanyStatus, and the compiler enforces it: this map is
 * `Record<CompanyStatus, …>`, so adding a state to the enum without a label
 * here fails the build rather than rendering a company with no pill.
 *
 * REJECTED and INFO_REQUESTED arrive with the registration-evidence review.
 * They take the tones the two existing non-terminal states already use —
 * danger for a decision that closed against the applicant, warning for one
 * waiting on them — so the column reads as one scale rather than five colours.
 */
const STATUS_CONFIG: Record<CompanyStatus, { label: string; tone: PillTone }> = {
  ACTIVE: { label: "Active", tone: "success" },
  SUSPENDED: { label: "Suspended", tone: "danger" },
  PENDING_VERIFICATION: { label: "Pending verification", tone: "warning" },
  REJECTED: { label: "Rejected", tone: "danger" },
  INFO_REQUESTED: { label: "Information requested", tone: "warning" },
};

interface PageProps {
  searchParams: Promise<{ status?: string; search?: string; page?: string }>;
}

type Company = Awaited<ReturnType<typeof getAdminCompanies>>["companies"][number];

export default async function CompaniesPage(props: PageProps) {
  const searchParams = normalizeSearchParams(await props.searchParams);
  await requireAdminSession();
  const tr = await getTranslations("adminCompanies");
  const locale = await getLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });

  const page = Math.max(1, parseInt(searchParams.page ?? "1", 10) || 1);
  const limit = 20;
  const status = Object.values(CompanyStatus).includes(searchParams.status as CompanyStatus)
    ? (searchParams.status as CompanyStatus)
    : undefined;
  const search = searchParams.search?.trim() || undefined;

  const { companies, total, statusCounts } = await getAdminCompanies({
    page,
    limit,
    status,
    search,
  });
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const countFor = (s: CompanyStatus) => statusCounts.find((c) => c.status === s)?._count._all ?? 0;
  const allCount = statusCounts.reduce((sum, c) => sum + c._count._all, 0);
  const href = (next: Record<string, string | undefined>) =>
    queryHref("/companies", searchParams, next);
  const filtered = Boolean(search || status);

  return (
    <AdminLayout>
      <div className="space-y-block">
        <PageHeader
          eyebrow={tr("B2B_trade")}
          title={tr("Buyer_companies")}
          description={tr("Verify_activate_and_suspend_buyer_organisations_Every_status_change_is_written_to_the_audi")}
          dateline={tr("Registered_companies_newest_first_Counts_in_the_band_below_are_of_the_whole_register_the_t")}
        />

        <CompanyCreateForm />

        <CellGrid cols={{ base: 2, lg: 4 }} density="compact">
          <Stat label={tr("Registered")} value={allCount} icon={Building2} />
          <Stat label={tr("Active")} value={countFor(CompanyStatus.ACTIVE)} icon={Building2} />
          <Stat
            label={tr("Pending_verification")}
            value={countFor(CompanyStatus.PENDING_VERIFICATION)}
            icon={Building2}
            chip={countFor(CompanyStatus.PENDING_VERIFICATION) > 0 ? "warning" : "neutral"}
          />
          <Stat label={tr("Suspended")} value={countFor(CompanyStatus.SUSPENDED)} icon={Building2} />
        </CellGrid>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <FilterTabs
            label={tr("Filter_companies_by_status")}
            tabs={[
              { href: href({ status: undefined }), label: tr("All"), count: allCount, active: !status },
              ...Object.values(CompanyStatus).map((s) => ({
                href: href({ status: s }),
                label: tr(`status.${s}`),
                count: countFor(s),
                active: status === s,
              })),
            ]}
          />
          <ConsoleSearch
            action="/companies"
            label={tr("Search_companies_by_name_or_CR_number")}
            placeholder={tr("Name_or_CR_number")}
            defaultValue={search}
            preserve={{ status }}
            clearHref={href({ search: undefined })}
          />
        </div>

        <LedgerTable<Company>
          rows={companies}
          getRowKey={(c) => c.id}
          stickyHead
          dateline={tr("Credit_limits_are_stored_without_a_currency_and_are_shown_exactly_as_recorded_Payment_term")}
          columns={[
            {
              key: "company",
              label: tr("Company"),
              render: (c) => (
                <>
                  <Link href={`/companies/${c.id}`} className="block truncate font-medium text-ink-1 underline-offset-2 hover:underline">{c.nameEn}</Link>
                  {c.nameAr && (
                    <span className="u-meta block truncate text-ink-3" dir="rtl">
                      {c.nameAr}
                    </span>
                  )}
                </>
              ),
            },
            {
              key: "registration",
              label: tr("CR_VAT"),
              hideOnMobile: true,
              width: "152px",
              render: (c) => (
                <>
                  {/* Mono is for identifiers. A registration number that is not
                      recorded is stated as not recorded, never as an em dash
                      that could be read as zero. */}
                  <span className="u-mono u-meta block text-ink-2">
                    {c.crNumber ?? tr("No_CR_recorded")}
                  </span>
                  {c.vatNumber && (
                    <span className="u-mono u-meta block text-ink-3">{c.vatNumber}</span>
                  )}
                </>
              ),
            },
            {
              key: "location",
              label: tr("Location"),
              hideOnMobile: true,
              width: "144px",
              render: (c) => (
                <span className="u-meta text-ink-2">
                  {c.city}, {c.country}
                </span>
              ),
            },
            {
              key: "activity",
              label: tr("Activity"),
              width: "168px",
              render: (c) => (
                <span className="u-meta flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-ink-2">
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3 w-3 text-ink-3" aria-hidden="true" />
                    <span className="fig">{c._count.members}</span> {tr("members")}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ShoppingCart className="h-3 w-3 text-ink-3" aria-hidden="true" />
                    <span className="fig">{c._count.orders}</span> {tr("orders")}
                  </span>
                  {c._count.rfqRequests > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <FileText className="h-3 w-3 text-ink-3" aria-hidden="true" />
                      <span className="fig">{c._count.rfqRequests}</span> {tr("rfqs")}
                    </span>
                  )}
                </span>
              ),
            },
            {
              key: "credit",
              label: tr("Credit"),
              numeric: true,
              width: "136px",
              render: (c) =>
                c.creditLimit ? (
                  <>
                    <span className="block text-ink-1">
                      {Number(c.creditLimit).toLocaleString()}
                    </span>
                    <span className="u-meta block text-ink-3">{tr("terms", { days: c.paymentTerms })}</span>
                  </>
                ) : (
                  <span className="u-meta text-ink-3">{tr("No_limit_set")}</span>
                ),
            },
            {
              key: "status",
              label: tr("Status"),
              width: "144px",
              render: (c) => (
                <StatusPill tone={STATUS_CONFIG[c.status].tone} dot={c.status !== "ACTIVE"}>
                  {tr(`status.${c.status}`)}
                </StatusPill>
              ),
            },
            {
              key: "joined",
              label: tr("Joined"),
              hideOnMobile: true,
              width: "104px",
              render: (c) => (
                <span className="tnum text-ink-2">{date.format(c.createdAt)}</span>
              ),
            },
            {
              key: "decision",
              label: tr("Decision"),
              align: "end",
              width: "176px",
              render: (c) => (
                <CompanyStatusActions companyId={c.id} name={c.nameEn} status={c.status} />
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
                headline={tr("No_company_matches_the_filters_currently_applied")}
                body={tr("Clearing_the_search_or_the_status_filter_returns_the_full_register")}
                action={
                  <Button variant="secondary" size="sm" asChild>
                    <Link href="/companies">{tr("Clear_the_filters")}</Link>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                variant="certificate"
                glyph={<Building2 />}
                eyebrow={tr("Nothing_registered")}
                headline={tr("No_buyer_organisation_has_registered_on_the_platform_yet")}
                body={tr("A_company_appears_here_as_soon_as_one_completes_B2B_registration_and_arrives_awaiting_veri")}
                action={
                  <Button variant="secondary" size="sm" asChild>
                    <Link href="/users">{tr("Review_registered_users")}</Link>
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
