import { normalizeSearchParams } from "@/lib/query-params";
import { requireAdminSession } from "@/lib/auth";
import { db, SellerStatus } from "@avenick/database";
import { AdminLayout } from "@/components/layout/admin-layout";
import Link from "next/link";

import { getLocale, getTranslations } from "next-intl/server";
import {
  Button,
  CellGrid,
  EmptyState,
  FieldWell,
  LedgerTable,
  NavItem,
  PageHeader,
  Stat,
  StatusPill,
  TierMark,
  type PillTone,
} from "@avenick/ui";
import { sellerTypeLabel, statusLabel, tierLabel } from "@/app/approvals/status-labels";
import { Pager, queryHref } from "@/components/console/chrome";
import { ArrowUpRight, BadgeCheck, CircleSlash2, Clock3, Plus, UsersRound } from "lucide-react";

export async function generateMetadata() {
  const t = await getTranslations("adminReview");
  return { title: t("meta.sellers") };
}

/** Enum → tone. Four semantic states, which is all an operator distinguishes. */
const STATUS_TONE: Record<string, PillTone> = {
  ACTIVE: "success",
  PENDING_REVIEW: "warning",
  SUSPENDED: "danger",
  REJECTED: "neutral",
};

/**
 * The queues an operator works, in the order they are worked. The enum value is
 * the identifier the query and the URL carry; `key` is what the label is looked
 * up under, because a module-scope constant has no translator in scope.
 */
const STATUS_FILTERS: Array<{ value?: SellerStatus; key: string }> = [
  { key: "all" },
  { value: "PENDING_REVIEW", key: "PENDING_REVIEW" },
  { value: "ACTIVE", key: "ACTIVE" },
  { value: "SUSPENDED", key: "SUSPENDED" },
];

type SellerRow = {
  id: string;
  businessNameEn: string;
  crNumber: string;
  type: string;
  tier: string;
  status: string;
  createdAt: Date;
  nameChangeRequestedAt: Date | null;
  user: { email: string };
  documents: { status: string }[];
  _count: { products: number };
};

/**
 * The tier column.
 *
 * Brass has a hard budget — it is the whole GCC gesture and it dies the moment
 * it becomes a fill on a hundred rows — so only the two earned tiers get the
 * mark. VERIFIED is the accent verdigris, which is the token reserved for trade
 * and verification, and STANDARD is what everyone is by default: it is a fact,
 * not a badge, so it is set as one.
 */
function Tier({
  tier,
  verifiedLabel,
  label,
}: {
  tier: string;
  verifiedLabel: string;
  label: string;
}) {
  if (tier === "PLATINUM" || tier === "GOLD") return <TierMark tier={tier} />;
  if (tier === "VERIFIED") return <StatusPill tone="accent">{verifiedLabel}</StatusPill>;
  return <span className="u-meta text-ink-3">{label}</span>;
}

/**
 * The document column. sellers.docs.none and sellers.docs.allDecided are
 * different facts and the old ✓ collapsed them into one — which, in a console
 * where approval rests on filed evidence, is the one place that must not be
 * ambiguous. A bare check mark also announced as "check mark" and nothing else.
 */
function Docs({
  documents,
  labels,
}: {
  documents: { status: string }[];
  /** Translated in the page; `pending` is a function because it carries a count. */
  labels: { none: string; allDecided: string; pending: (count: number) => string };
}) {
  if (documents.length === 0) return <span className="u-meta text-ink-3">{labels.none}</span>;
  const pending = documents.filter((doc) => doc.status === "PENDING_REVIEW").length;
  if (pending > 0) return <StatusPill tone="warning">{labels.pending(pending)}</StatusPill>;
  return <span className="u-meta text-ink-2">{labels.allDecided}</span>;
}

const PAGE_SIZE = 50;

function isSellerStatus(value: unknown): value is SellerStatus {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SellerStatus, value);
}

export default async function SellersPage(props: {
  searchParams: Promise<{ status?: string; page?: string; nameChange?: string }>;
}) {
  const searchParams = normalizeSearchParams(await props.searchParams);
  await requireAdminSession();
  const t = await getTranslations("adminReview");
  const locale = await getLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const numberLocale = locale === "ar" ? "ar-u-nu-latn" : "en-AE";
  const status = isSellerStatus(searchParams.status) ? searchParams.status : undefined;
  // Live stores waiting on a rename stay ACTIVE, so no status tab would single them out.
  const renameWaiting = { nameChangeRequestedAt: { not: null }, deletedAt: null };
  const where = {
    ...(status ? { status } : {}),
    ...(searchParams.nameChange === "pending" ? renameWaiting : { deletedAt: null }),
  };
  const [statusGroups, total, renameCount] = await Promise.all([
    db.sellerProfile.groupBy({
      by: ["status"],
      where: { deletedAt: null },
      _count: { _all: true },
    }),
    db.sellerProfile.count({ where }),
    db.sellerProfile.count({ where: renameWaiting }),
  ]);
  const statusCounts = Object.fromEntries(
    statusGroups.map((group) => [group.status, group._count._all]),
  ) as Record<string, number>;
  const allCount = statusGroups.reduce((sum, group) => sum + group._count._all, 0);
  const pendingCount = statusCounts.PENDING_REVIEW ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const requestedPage = Math.max(1, parseInt(searchParams.page ?? "1", 10) || 1);
  const page = Math.min(requestedPage, totalPages);
  const href = (next: Record<string, string | undefined>) =>
    queryHref("/sellers", searchParams, next);

  const sellers = await db.sellerProfile.findMany({
    where,
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    include: {
      user: { select: { email: true, firstName: true, lastName: true } },
      documents: { select: { id: true, status: true } },
      _count: { select: { products: true } },
    },
  });

  const activeFilter = STATUS_FILTERS.find((f) => f.value === status) ?? STATUS_FILTERS[0];
  const activeFilterLabel = t(`sellers.filters.${activeFilter.key}`);
  // The in-sentence form is its own message rather than a .toLowerCase() of the
  // tab label: English lower-cases it inside a sentence, Arabic does not change.
  const activeFilterInline = t(`sellers.filtersInline.${activeFilter.key}`);
  const docLabels = {
    none: t("sellers.docs.none"),
    allDecided: t("sellers.docs.allDecided"),
    pending: (count: number) =>
      t("sellers.docs.pending", { count, total: count.toLocaleString("en-US") }),
  };
  const verifiedLabel = t("sellers.verified");

  return (
    <AdminLayout pendingCount={pendingCount}>
      <div className="space-y-4">
        <PageHeader
          title={t("sellers.title")}
          density="compact"
          // LAW E. The query takes 100, so this counts what was LOADED, never how
          // many accounts match. "N accounts match this filter" said of a
          // truncated page is a claim about the size of the supply base that the
          // page has no basis for.
          description={t("sellers.description", {
            count: total,
            total: total.toLocaleString(numberLocale),
          })}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" asChild>
                <Link href="/sellers/new">
                  <Plus className="h-4 w-4" aria-hidden="true" /> Add seller
                </Link>
              </Button>
              {renameCount > 0 && <Button size="sm" variant="secondary" asChild>
                <Link href="/sellers?nameChange=pending">
                  {t("sellers.nameChanges", { count: renameCount })}
                </Link>
              </Button>}
              {pendingCount > 0 && <Button size="sm" asChild>
                <Link href="/sellers/pending">
                  {t("sellers.filters.PENDING_REVIEW")}
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>}
            </div>
          }
        />

        <CellGrid cols={{ base: 2, lg: 4 }} density="compact">
          <Stat
            label={t("sellers.filters.all")}
            value={allCount}
            rank="section"
            icon={UsersRound}
            href={href({ status: undefined })}
            linkComponent={Link}
          />
          <Stat
            label={t("sellers.filters.PENDING_REVIEW")}
            value={pendingCount}
            icon={Clock3}
            chip={pendingCount > 0 ? "warning" : "neutral"}
            href={href({ status: "PENDING_REVIEW" })}
            linkComponent={Link}
          />
          <Stat
            label={t("sellers.filters.ACTIVE")}
            value={statusCounts.ACTIVE ?? 0}
            icon={BadgeCheck}
            chip="success"
            href={href({ status: "ACTIVE" })}
            linkComponent={Link}
          />
          <Stat
            label={t("sellers.filters.SUSPENDED")}
            value={statusCounts.SUSPENDED ?? 0}
            icon={CircleSlash2}
            chip={(statusCounts.SUSPENDED ?? 0) > 0 ? "danger" : "neutral"}
            href={href({ status: "SUSPENDED" })}
            linkComponent={Link}
          />
        </CellGrid>

        <LedgerTable<SellerRow>
          rows={sellers}
          getRowKey={(seller) => seller.id}
          stickyHead
          density="compact"
          title={activeFilterLabel}
          dateline={t("sellers.dateline", {
            filter: activeFilterLabel,
            page: page.toLocaleString(numberLocale),
            pages: totalPages.toLocaleString(numberLocale),
          })}
          toolbar={
            <FieldWell
              as="nav"
              aria-label={t("sellers.filterLabel")}
              className="flex max-w-[calc(100vw-4rem)] flex-wrap gap-1 p-1 sm:max-w-none"
            >
              {STATUS_FILTERS.map((filter) => (
                <NavItem
                  key={filter.value ?? "all"}
                  href={href({ status: filter.value, nameChange: undefined })}
                  label={t(`sellers.filters.${filter.key}`)}
                  badge={filter.value ? (statusCounts[filter.value] ?? 0) : allCount}
                  orientation="horizontal"
                  active={filter.value === activeFilter.value}
                  linkComponent={Link}
                />
              ))}
            </FieldWell>
          }
          rowProps={() => ({ className: "u-state-wash" })}
          columns={[
            {
              key: "seller",
              label: t("sellers.columns.seller"),
              render: (seller) => (
                <div className="min-w-0">
                  <p className="font-medium text-ink-1">{seller.businessNameEn}</p>
                  <p className="u-meta truncate text-ink-3">{seller.user.email}</p>
                  {seller.nameChangeRequestedAt && (
                    <StatusPill tone="warning">{t("sellers.nameChangeWaiting")}</StatusPill>
                  )}
                </div>
              ),
            },
            {
              key: "cr",
              label: t("sellers.columns.cr"),
              hideOnMobile: true,
              // Mono is for identifiers. A commercial registration number is one.
              render: (seller) => (
                <span className="u-meta u-mono text-ink-2">{seller.crNumber}</span>
              ),
            },
            {
              key: "type",
              label: t("sellers.columns.type"),
              hideOnMobile: true,
              render: (seller) => (
                <span className="u-meta text-ink-2">{sellerTypeLabel(t, seller.type)}</span>
              ),
            },
            {
              key: "tier",
              label: t("sellers.columns.tier"),
              render: (seller) => (
                <Tier
                  tier={seller.tier}
                  verifiedLabel={verifiedLabel}
                  label={tierLabel(t, seller.tier)}
                />
              ),
            },
            {
              key: "status",
              label: t("sellers.columns.status"),
              render: (seller) => (
                <StatusPill tone={STATUS_TONE[seller.status] ?? "neutral"}>
                  {statusLabel(t, seller.status)}
                </StatusPill>
              ),
            },
            {
              key: "products",
              label: t("sellers.columns.products"),
              numeric: true,
              render: (seller) => seller._count.products,
            },
            {
              key: "docs",
              label: t("sellers.columns.documents"),
              render: (seller) => <Docs documents={seller.documents} labels={docLabels} />,
            },
            {
              key: "created",
              label: t("sellers.columns.applied"),
              hideOnMobile: true,
              render: (seller) => (
                <span className="u-meta tnum text-ink-3">
                  {date.format(seller.createdAt)}
                </span>
              ),
            },
            {
              key: "actions",
              label: t("sellers.columns.record"),
              align: "end",
              render: (seller) => (
                <Button variant="ghost" size="xs" asChild>
                  <Link href={`/sellers/${seller.id}`}>
                    {t("sellers.open")}
                    <span className="sr-only">
                      {t("sellers.openSr", { name: seller.businessNameEn })}
                    </span>
                  </Link>
                </Button>
              ),
            },
          ]}
          footer={
            <Pager
              page={page}
              totalPages={totalPages}
              hrefFor={(nextPage) => href({ page: String(nextPage), status })}
              summary={t("sellers.pager", {
                count: total,
                total: total.toLocaleString(numberLocale),
              })}
            />
          }
          empty={
            <EmptyState
              eyebrow={t("sellers.empty.eyebrow")}
              headline={
                activeFilter.value
                  ? t("sellers.empty.headlineFiltered", { filter: activeFilterInline })
                  : t("sellers.empty.headline")
              }
              body={t("sellers.empty.body")}
              action={
                activeFilter.value ? (
                  <Button variant="secondary" size="sm" asChild>
                    <Link href="/sellers">{t("sellers.empty.showAll")}</Link>
                  </Button>
                ) : undefined
              }
            />
          }
        />
      </div>
    </AdminLayout>
  );
}
