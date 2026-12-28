import { normalizeSearchParams } from "@/lib/query-params";
import { requireAdminSession } from "@/lib/auth";
import { AdminLayout } from "@/components/layout/admin-layout";
import { getAuditLogs, getAuditEntityTypes, AuditAction } from "@avenick/database";
import { FilterTabs, Pager, ConsoleSearch, queryHref } from "@/components/console/chrome";
import { getLocale, getTranslations } from "next-intl/server";
import { ScrollText, X } from "lucide-react";
import Link from "next/link";
import { Button, EmptyState, LedgerTable, PageHeader, StatusPill, type PillTone } from "@avenick/ui";

export async function generateMetadata() {
  const t = await getTranslations("adminAudit");
  return { title: t("title") };
}
export const dynamic = "force-dynamic";
const ACTION_TONE: Record<string, PillTone> = { REJECT: "danger", SUSPEND: "danger", DELETE: "danger" };
interface PageProps {
  searchParams: Promise<{ entityType?: string; action?: string; search?: string; page?: string; sellerId?: string; companyId?: string; entityId?: string; actorId?: string }>;
}
type AuditRow = Awaited<ReturnType<typeof getAuditLogs>>["logs"][number];
function detailOf(log: AuditRow): string | null {
  const after = (log.after ?? {}) as Record<string, unknown>;
  const before = (log.before ?? {}) as Record<string, unknown>;
  if (typeof after.reason === "string" && after.reason.trim()) return after.reason;
  if (before.status && after.status) return `${String(before.status)} → ${String(after.status)}`;
  if (after.status) return `→ ${String(after.status)}`;
  return null;
}

export default async function AuditPage(props: PageProps) {
  await requireAdminSession();
  const searchParams = normalizeSearchParams(await props.searchParams);
  const [t, locale] = await Promise.all([getTranslations("adminAudit"), getLocale()]);
  const page = Number(searchParams.page ?? 1);
  const limit = 50;
  const action = Object.values(AuditAction).includes(searchParams.action as AuditAction) ? searchParams.action as AuditAction : undefined;
  const { entityType, search, sellerId, companyId, entityId, actorId } = searchParams;
  const scope = { sellerId, companyId, entityId, actorId };
  const [{ logs, total }, entityTypes] = await Promise.all([
    getAuditLogs({ page, limit, entityType, action, search, ...scope }), getAuditEntityTypes(),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const href = (next: Record<string, string | undefined>) => queryHref("/audit", searchParams, next);
  const filtered = Boolean(search || entityType || action || page > 1 || Object.values(scope).some(Boolean));
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" });
  return (
    <AdminLayout>
      <div className="space-y-block">
        <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("description")}
          actions={<StatusPill>{t("readonly")}</StatusPill>} dateline={t("dateline", { count: total })} />
        <div className="flex flex-wrap items-start gap-3">
          <FilterTabs label={t("entityFilter")} tabs={[
            { href: href({ entityType: undefined }), label: t("allEntities"), active: !entityType },
            ...entityTypes.map((type) => ({ href: href({ entityType: type }), label: type, active: entityType === type })),
          ]} />
          <ConsoleSearch className="ms-auto" action="/audit" label={t("searchLabel")} placeholder={t("searchPlaceholder")}
            defaultValue={search} preserve={{ entityType, action, ...scope }} clearHref={href({ search: undefined })} />
        </div>
        {Object.entries(scope).filter(([, value]) => value).map(([key, value]) => (
          <p key={key} className="flex flex-wrap items-center gap-2 u-meta">
            <span>{t(key)}: <bdi className="u-mono break-all">{value}</bdi></span>
            <Link className="u-focus underline" href={href({ [key]: undefined })}>{t("clearFilter")}</Link>
          </p>
        ))}
        {action && <p className="flex flex-wrap items-center gap-2">
          <span className="u-meta text-ink-3">{t("showing")}</span>
          <StatusPill tone={ACTION_TONE[action] ?? "neutral"}>{action.replace(/_/g, " ")}</StatusPill>
          <Button variant="ghost" size="xs" asChild><Link href={href({ action: undefined })}><X className="h-3 w-3" aria-hidden="true" />{t("allActions")}</Link></Button>
        </p>}
        <LedgerTable<AuditRow> rows={logs} getRowKey={(log) => log.id} density="compact" stickyHead columns={[
          { key: "time", label: t("recorded"), render: (log) => <span className="tnum text-ink-2">{date.format(log.createdAt)} UTC</span> },
          { key: "actor", label: t("actor"), render: (log) => log.actor ? <>
            <span className="block text-ink-1">{`${log.actor.firstName} ${log.actor.lastName}`.trim() || log.actor.email}</span>
            <bdi className="u-meta block break-all text-ink-3">{log.actor.email}</bdi>
          </> : <span className="u-meta text-ink-3">{t("actorUnavailable")}</span> },
          { key: "action", label: t("action"), render: (log) => <Link href={href({ action: log.action })} className="u-focus inline-block rounded-nested">
            <StatusPill tone={ACTION_TONE[log.action] ?? "neutral"}>{log.action.replace(/_/g, " ")}</StatusPill><span className="sr-only"> — {t("onlyAction")}</span>
          </Link> },
          { key: "entity", label: t("entity"), render: (log) => <>
            <Link href={href({ entityType: log.entityType })} className="u-focus flex min-h-6 items-center rounded-nested text-ink-1 underline-offset-4 hover:underline">{log.entityType}<span className="sr-only"> — {t("onlyEntity")}</span></Link>
            <Link href={href({ entityId: log.entityId })} className="u-focus u-mono u-meta flex min-h-6 items-center break-all text-ink-3 underline"><bdi>{log.entityId}</bdi></Link>
          </> },
          { key: "detail", label: t("changed"), render: (log) => <div className="min-w-0 max-w-sm space-y-2">
            <p className="text-ink-2 break-words">{detailOf(log) ?? t("noSummary")}</p>
            {(log.before !== null || log.after !== null) && <details>
              <summary className="u-focus min-h-6 cursor-pointer rounded-nested text-primary-ink">{t("inspect")}</summary>
              {(["before", "after"] as const).map((key) => <div key={key} className="mt-2">
                <p className="u-meta text-ink-2">{t(key)}</p>
                <pre dir="ltr" className="u-mono u-meta whitespace-pre-wrap break-all text-ink-2">{JSON.stringify(log[key], null, 2)}</pre>
              </div>)}
            </details>}
          </div> },
        ]} footer={<Pager page={page} totalPages={totalPages} hrefFor={(p) => href({ page: String(p) })}
          summary={t("summary", { count: total, filtered: filtered ? "yes" : "no" })} />}
          empty={<EmptyState variant={filtered ? undefined : "certificate"} glyph={filtered ? undefined : <ScrollText />}
            eyebrow={t(filtered ? "noMatch" : "none")} headline={t(filtered ? "noMatchTitle" : "noneTitle")}
            body={t(filtered ? "noMatchBody" : "noneBody")} action={<Button variant="secondary" size="sm" asChild>
              <Link href={filtered || page > 1 ? "/audit" : "/dashboard"}>{t(filtered || page > 1 ? "clearAll" : "back")}</Link>
            </Button>} />} />
      </div>
    </AdminLayout>
  );
}
