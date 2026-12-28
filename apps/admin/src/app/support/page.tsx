import { getLocale, getTranslations } from "next-intl/server";
import { normalizeSearchParams } from "@/lib/query-params";
import { Pager, queryHref } from "@/components/console/chrome";
import { requireAdminSession } from "@/lib/auth";
import { AdminLayout } from "@/components/layout/admin-layout";
import { getAdminSupportQueue } from "@avenick/database";
import { setTicketStatus } from "./actions";
import { MessageSquare, Clock, CheckCircle, Activity, Scale, Gauge } from "lucide-react";
import Link from "next/link";
import {
  Button, CellGrid, EmptyState, LedgerTable, PageHeader, Stat, StatusPill, type PillTone,
} from "@avenick/ui";

export async function generateMetadata() { const tr = await getTranslations("adminSupport"); return { title: tr("title") }; }

/** Enum → tone and label. The four states an operator distinguishes, and nothing else. */
const STATUS: Record<string, { label: string; tone: PillTone }> = {
  OPEN: { label: "Open", tone: "warning" },
  IN_PROGRESS: { label: "In progress", tone: "accent" },
  RESOLVED: { label: "Resolved", tone: "success" },
  CLOSED: { label: "Closed", tone: "neutral" },
};

const PRIORITY_TONE: Record<string, PillTone> = {
  URGENT: "danger",
  HIGH: "warning",
  NORMAL: "neutral",
  LOW: "neutral",
};

type Ticket = {
  id: string;
  ticketNumber: string;
  subject: string;
  description: string;
  orderRef: string | null;
  category: string;
  priority: string;
  status: string;
  createdAt: Date;
  user: { firstName: string; lastName: string; email: string };
};



/**
 * One transition, as a real form posting a server action.
 *
 * The three of them deliberately do NOT look alike. Round one rendered them as
 * three identical 12px links in a row — Start / Resolve / Close — and in a
 * hundred-row queue the wrong one gets hit. Weight separates them instead of
 * colour, which survives both themes: the forward step is a raised secondary,
 * closing is a flat ghost.
 */
function Transition({
  id,
  number,
  to,
  label,
  variant,
}: {
  id: string;
  /** The ticket's own number, so a hundred identical buttons are not all "Start ticket". */
  number: string;
  to: "IN_PROGRESS" | "RESOLVED" | "CLOSED";
  label: string;
  variant: "secondary" | "ghost";
}) {
  return (
    <form action={setTicketStatus.bind(null, id, to)}>
      <Button type="submit" variant={variant} size="xs">
        {label}
        <span className="sr-only"> {number}</span>
      </Button>
    </form>
  );
}

export default async function SupportPage(props: { searchParams: Promise<{ page?: string; settledPage?: string }> }) {
  await requireAdminSession();
  const tr = await getTranslations("adminSupport");
  const locale = await getLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const searchParams = normalizeSearchParams(await props.searchParams);
  const page = Number(searchParams.page ?? 1);
  const settledPage = Number(searchParams.settledPage ?? 1);
  const { live, settled, counts, limit } = await getAdminSupportQueue(page, settledPage);
  const count = (status: string) => counts.find(c => c.status === status)?._count._all ?? 0;
  const liveCount = count("OPEN") + count("IN_PROGRESS");
  const settledCount = count("RESOLVED") + count("CLOSED");
  const href = (next: Record<string, string>) => queryHref("/support", searchParams, next);

  const identity = (t: Ticket) => (
    <Link href={`/support/${t.id}`} className="u-focus block min-w-0 rounded-nested">
      <span className="block truncate font-medium text-ink-1">{t.subject}</span>
      <span className="u-meta block truncate text-ink-3">
        <span className="u-mono">{t.ticketNumber}</span> · {t.user.firstName} {t.user.lastName}
        {t.orderRef && <> · <span className="u-mono">{t.orderRef}</span></>}
      </span>
    </Link>
  );

  return (
    <AdminLayout>
      <div className="space-y-block">
        <PageHeader
          eyebrow={tr("Support")}
          title={tr("Support_tickets")}
          description={tr("Customer_tickets_raised_across_the_marketplace_Every_status_change_is_written_to_the_audit")}
          dateline={tr("Open_and_settled_tickets_are_paged_separately_Counts_describe_the_whole_register")}
          actions={
            <>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/disputes">
                  <Scale className="h-3.5 w-3.5" aria-hidden="true" /> {tr("Disputes")}
                </Link>
              </Button>
              <Button variant="secondary" size="sm" asChild>
                <Link href="/sla">
                  <Gauge className="h-3.5 w-3.5" aria-hidden="true" /> {tr("SLA_monitor")}
                </Link>
              </Button>
            </>
          }
        />

        <CellGrid cols={{ base: 2, lg: 4 }} density="compact">
          <Stat label={tr("Open")} value={count("OPEN")} icon={Clock} chip={count("OPEN") > 0 ? "warning" : "neutral"} />
          <Stat label={tr("In_progress")} value={count("IN_PROGRESS")} icon={Activity} />
          <Stat label={tr("Resolved")} value={count("RESOLVED")} icon={CheckCircle} />
          <Stat label={tr("Registered")} value={liveCount + settledCount} icon={MessageSquare} note={tr("Of_the_whole_register")} />
        </CellGrid>

        <LedgerTable<Ticket>
          title={tr("Awaiting_a_person")}
          dateline={tr("Open_and_in_progress_tickets_newest_first")}
          footer={<Pager page={page} totalPages={Math.max(1, Math.ceil(liveCount / limit))} hrefFor={(p) => href({ page: String(p) })} summary={tr("activeCount", { count: liveCount })} />}
          rows={live}
          getRowKey={(t) => t.id}
          stickyHead
          columns={[
            { key: "subject", label: tr("Ticket"), render: identity },
            {
              key: "category",
              label: tr("Category"),
              hideOnMobile: true,
              width: "128px",
              render: (t) => <span className="u-meta text-ink-2">{tr(`category.${t.category}`)}</span>,
            },
            {
              key: "priority",
              label: tr("Priority"),
              width: "96px",
              render: (t) => <StatusPill tone={PRIORITY_TONE[t.priority] ?? "neutral"}>{tr(`priority.${t.priority}`)}</StatusPill>,
            },
            {
              key: "status",
              label: tr("Status"),
              width: "112px",
              render: (t) => (
                <StatusPill tone={STATUS[t.status]?.tone ?? "neutral"} dot>
                  {tr(`status.${t.status}`)}
                </StatusPill>
              ),
            },
            {
              key: "opened",
              label: tr("Opened"),
              hideOnMobile: true,
              width: "88px",
              render: (t) => <span className="tnum text-ink-2">{date.format(t.createdAt)}</span>,
            },
            {
              key: "decision",
              label: tr("Decision"),
              align: "end",
              width: "184px",
              // ONE forward step per row, and only the one this register has
              // always offered. A "Close" on every live row would let a ticket
              // go from OPEN straight to CLOSED with no resolution ever
              // recorded — a path the detail screen deliberately does not
              // expose, and a capability a presentation pass has no business
              // adding. Closing happens on the ticket, where the resolution the
              // customer is owed was written.
              render: (t) => (
                <div className="flex items-center justify-end gap-1.5">
                  {t.status === "OPEN" && (
                    <Transition id={t.id} number={t.ticketNumber} to="IN_PROGRESS" label={tr("Start")} variant="secondary" />
                  )}
                  {t.status === "IN_PROGRESS" && (
                    <Transition id={t.id} number={t.ticketNumber} to="RESOLVED" label={tr("Resolve")} variant="secondary" />
                  )}
                </div>
              ),
            },
          ]}
          empty={
            <EmptyState
              variant="certificate"
              glyph={<MessageSquare />}
              eyebrow={tr("Queue_clear")}
              headline={tr("No_ticket_in_the_loaded_set_is_waiting_on_a_person")}
              body={tr("A_ticket_appears_here_the_moment_a_customer_files_one_and_leaves_it_when_someone_resolves_")}
              action={
                <Button variant="secondary" size="sm" asChild>
                  <Link href="/sla">{tr("Check_responsiveness")}</Link>
                </Button>
              }
            />
          }
        />

        <LedgerTable<Ticket>
          title={tr("Already_settled")}
          dateline={tr("Resolved_and_closed_tickets_in_the_loaded_set_newest_first")}
          rows={settled}
          getRowKey={(t) => t.id}
          density="compact"
          columns={[
            { key: "subject", label: tr("Ticket"), render: identity },
            {
              key: "category",
              label: tr("Category"),
              hideOnMobile: true,
              width: "128px",
              render: (t) => <span className="u-meta text-ink-2">{tr(`category.${t.category}`)}</span>,
            },
            {
              key: "status",
              label: tr("Status"),
              width: "112px",
              render: (t) => (
                <StatusPill tone={STATUS[t.status]?.tone ?? "neutral"}>{tr(`status.${t.status}`)}</StatusPill>
              ),
            },
            {
              key: "opened",
              label: tr("Opened"),
              align: "end",
              width: "88px",
              render: (t) => <span className="tnum text-ink-2">{date.format(t.createdAt)}</span>,
            },
          ]}
          footer={<Pager page={settledPage} totalPages={Math.max(1, Math.ceil(settledCount / limit))} hrefFor={(p) => href({ settledPage: String(p), page: String(page) })} summary={tr("settledCount", { count: settledCount })} />}
          empty={
            <EmptyState
              eyebrow={tr("Nothing_recorded")}
              headline={tr("No_ticket_in_the_loaded_set_has_been_resolved_or_closed")}
              body={tr("A_ticket_moves_here_once_someone_records_a_decision_on_it")}
            />
          }
        />
      </div>
    </AdminLayout>
  );
}
