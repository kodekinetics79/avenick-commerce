import Link from "next/link";
import { requireSellerPermission } from "@/lib/auth";
import { listSellerSupportTickets } from "@avenick/database";
import { getLocale, getTranslations } from "next-intl/server";
import { SellerLayout } from "@/components/layout/seller-layout";
import { cn } from "@avenick/utils";
import { formatCalendarDate } from "@/lib/localized-date";
import {
  Button,
  CellGrid,
  Dateline,
  EmptyState,
  Eyebrow,
  PageHeader,
  Stat,
  StatusPill,
  Surface,
  type PillTone,
} from "@avenick/ui";
import { AlertCircle, CheckCircle, Clock, LifeBuoy } from "lucide-react";
import { SupportReplyForm, SupportTicketForm } from "./support-form";

const STATUS: Record<string, { tone: PillTone; icon: typeof Clock; rule: string; open: boolean }> =
  {
    OPEN: { tone: "warning", icon: AlertCircle, rule: "border-warning", open: true },
    IN_PROGRESS: { tone: "primary", icon: Clock, rule: "border-primary", open: true },
    RESOLVED: { tone: "success", icon: CheckCircle, rule: "border-transparent", open: false },
    CLOSED: { tone: "neutral", icon: CheckCircle, rule: "border-transparent", open: false },
  };

const statusView = (status: string) =>
  STATUS[status] ?? {
    tone: "neutral" as PillTone,
    icon: Clock,
    rule: "border-transparent",
    open: false,
  };

const TICKET_LIMIT = 50;

export async function generateMetadata() {
  const t = await getTranslations("sellerRelations.support");
  return { title: t("metaTitle") };
}

export default async function TicketsPage(props: {
  searchParams?: Promise<{ ticket?: string; supportDone?: string; supportError?: string }>;
}) {
  const searchParams = await props.searchParams;
  const { seller, membership } = await requireSellerPermission("support.view");
  const t = await getTranslations("sellerRelations.support");
  const locale = await getLocale();
  const statusLabel = (status: string) =>
    status in STATUS ? t(`status.${status}`) : status.replace(/_/g, " ").toLowerCase();
  const priorityLabel = (priority: string) =>
    ["LOW", "NORMAL", "HIGH", "URGENT"].includes(priority)
      ? t(`priority.${priority}`)
      : priority.toLowerCase();
  const canManage =
    membership.permissions.includes("*") || membership.permissions.includes("support.manage");
  const {
    tickets,
    total,
    open: openTicketCount,
  } = await listSellerSupportTickets(seller.id, TICKET_LIMIT);

  const openTickets = tickets.filter((ticket) => statusView(ticket.status).open);
  const settledTickets = tickets.filter((ticket) => !statusView(ticket.status).open);
  const capped = total > tickets.length;

  const groups = [
    { key: "open", title: t("groups.open"), rows: openTickets, note: t("groups.openNote") },
    {
      key: "settled",
      title: t("groups.settled"),
      rows: settledTickets,
      note: t("groups.settledNote"),
    },
  ].filter((group) => group.rows.length > 0);

  return (
    <SellerLayout
      sellerName={seller.businessNameEn}
      tier={seller.tier}
      permissions={membership.permissions}
    >
      <div className="space-y-block">
        {(searchParams?.ticket || searchParams?.supportDone || searchParams?.supportError) && (
          <Surface
            rung={1}
            tone={searchParams?.supportError ? "danger" : "success"}
            role="status"
            className="p-4"
          >
            <p className="u-ui text-ink-1">
              {searchParams?.supportError ??
                (searchParams?.ticket
                  ? t("created", { ticket: searchParams.ticket })
                  : t("replied"))}
            </p>
          </Surface>
        )}
        <PageHeader
          className="mb-0"
          eyebrow={t("eyebrow")}
          title={t("title")}
          description={t("description")}
          dateline={
            capped
              ? t("capped", { shown: String(tickets.length), total: String(total) })
              : t("dateline")
          }
          actions={canManage ? <SupportTicketForm /> : undefined}
        />

        {/* Open leads at section rank. A row of four identically-weighted counts
            is exactly why nothing on a console page could be subordinate to
            anything — the number a supplier came for is the one still waiting. */}
        <CellGrid cols={{ base: 2, lg: 4 }}>
          <Stat
            label={t("waiting")}
            value={openTicketCount}
            rank="section"
            icon={AlertCircle}
            chip={openTicketCount > 0 ? "warning" : "neutral"}
            note={t("waitingNote")}
          />
          <Stat
            label={t("resolved")}
            value={tickets.filter((t) => t.status === "RESOLVED").length}
            icon={CheckCircle}
            note={t("resolvedNote")}
          />
          <Stat
            label={t("closed")}
            value={tickets.filter((t) => t.status === "CLOSED").length}
            icon={CheckCircle}
            note={t("closedNote")}
          />
          <Stat label={t("listed")} value={tickets.length} icon={LifeBuoy} note={t("listedNote")} />
        </CellGrid>

        {tickets.length === 0 ? (
          <EmptyState
            variant="certificate"
            glyph={<LifeBuoy />}
            eyebrow={t("emptyEyebrow")}
            headline={t("emptyHeadline")}
            body={t("emptyBody")}
            action={
              canManage ? (
                <SupportTicketForm />
              ) : (
                <Button variant="secondary" size="sm" asChild>
                  <Link href="/support/contact">{t("contact")}</Link>
                </Button>
              )
            }
          />
        ) : (
          <div className="space-y-block">
            {groups.map((group) => (
              <section key={group.key} aria-label={group.title} className="space-y-2">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <Eyebrow as="h2">
                    {group.title} — {group.rows.length}
                  </Eyebrow>
                  <Dateline className="min-w-0">{group.note}</Dateline>
                </div>

                <Surface rung={1} className="overflow-hidden">
                  <ul className="divide-y divide-hairline">
                    {group.rows.map((ticket) => {
                      const view = statusView(ticket.status);
                      const StatusIcon = view.icon;
                      return (
                        <li
                          key={ticket.id}
                          // Always 3px, only the colour changes, so a resolved
                          // row and an open one cannot differ in width.
                          className={cn("border-s-[3px] px-4 py-3", view.rule)}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                            <div className="min-w-0 flex-1">
                              {/* Mono for the reference, which is exactly what
                                  mono is reserved for. It is also the string the
                                  platform will ask for. */}
                              <span className="u-mono u-micro text-ink-3">
                                {ticket.ticketNumber}
                              </span>
                              <p className="u-ui font-medium text-ink-1">{ticket.subject}</p>
                              {ticket.fromBuyer && (
                                <p className="u-meta text-ink-3">{t("buyerTicket")}</p>
                              )}
                            </div>
                            <StatusPill tone={view.tone} className="shrink-0">
                              <StatusIcon className="h-3 w-3" aria-hidden="true" />
                              {statusLabel(ticket.status)}
                            </StatusPill>
                          </div>
                          {ticket.description && (
                            <p className="u-meta mt-1 max-w-prose whitespace-pre-wrap text-ink-2">
                              {ticket.description}
                            </p>
                          )}
                          {ticket.replyTotal > ticket.replies.length && (
                            <Dateline className="mt-2">
                              {t("latest", {
                                shown: String(ticket.replies.length),
                                total: String(ticket.replyTotal),
                              })}
                            </Dateline>
                          )}
                          {ticket.replies.length > 0 && (
                            <ol
                              className="mt-2 space-y-1.5 border-s border-hairline ps-3"
                              aria-label={t("conversation")}
                            >
                              {ticket.replies.map((reply) => (
                                <li key={reply.id} className="u-meta text-ink-2">
                                  <span className="font-medium text-ink-1">
                                    {reply.authorRole === "PLATFORM" ? t("platform") : reply.authorRole === "CUSTOMER" ? t("customer") : t("seller")}:
                                  </span>{" "}
                                  <span className="whitespace-pre-wrap">{reply.body}</span>
                                </li>
                              ))}
                            </ol>
                          )}
                          {canManage && ticket.status !== "CLOSED" && (
                            <SupportReplyForm ticketId={ticket.id} />
                          )}
                          <Dateline className="mt-1.5">
                            {priorityLabel(ticket.priority)} · {t("raised")}{" "}
                            {/* The portal's own date shape, not a raw ISO
                                string: every other date a supplier reads here is
                                "3 Sep 2026", and toISOString additionally renders
                                in UTC, so a ticket raised late in a Gulf evening
                                printed the previous day. */}
                            {formatCalendarDate(ticket.createdAt, locale)}
                            {ticket.orderRef ? ` · ${t("order")} ${ticket.orderRef}` : ""}
                          </Dateline>
                        </li>
                      );
                    })}
                  </ul>
                </Surface>
              </section>
            ))}
          </div>
        )}
      </div>
    </SellerLayout>
  );
}
