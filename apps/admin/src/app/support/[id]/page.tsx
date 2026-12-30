import { getLocale, getTranslations } from "next-intl/server";
import { requireAdminSession } from "@/lib/auth";
import { AdminLayout } from "@/components/layout/admin-layout";
import { getSupportTicket, listWithheldSupportTicketIds } from "@avenick/database";
import { replyToSupportTicket, setTicketStatus } from "../actions";
import { User, Tag, Package } from "lucide-react";

import { notFound } from "next/navigation";
import { Textarea } from "@avenick/ui";
import Link from "next/link";
import {
  Button,
  CellGrid,
  Dateline,
  Eyebrow,
  FieldWell,
  PageHeader,
  Stat,
  StatusPill,
  Surface,
  type PillTone,
} from "@avenick/ui";

export const metadata = { title: "Ticket Detail" };
export const dynamic = "force-dynamic";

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

export default async function TicketDetailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ reply?: string; replyError?: string }> }) {
  const params = await props.params;
  const feedback = await props.searchParams;
  await requireAdminSession();
  const tr = await getTranslations("adminSupportDetail");
  const labels = await getTranslations("adminSupport");
  const locale = await getLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

  const ticket = await getSupportTicket(params.id);
  if (!ticket) notFound();
  // A buyer ticket on a multi-supplier order stays with the platform team even
  // if it was once attached to one supplier.
  const sharedWithSupplier = !!ticket.sellerId
    && (await listWithheldSupportTicketIds({ ticketIds: [ticket.id] })).length === 0;

  const status = STATUS[ticket.status] ?? STATUS["OPEN"]!;

  // Exactly one forward action and, where the state allows it, one way back.
  // Round one offered up to four buttons in four different hand-mixed colours —
  // a green fill, a slate fill, a primary fill and an outline — which is four
  // vocabularies for one decision. Weight carries the rank now: the forward step
  // is raised, everything else is flat.
  const transitions: Array<{
    to: "IN_PROGRESS" | "RESOLVED" | "CLOSED" | "OPEN";
    label: string;
    variant: "primary" | "secondary" | "ghost";
  }> = [];
  if (ticket.status === "OPEN")
    transitions.push({ to: "IN_PROGRESS", label: tr("Start_working"), variant: "primary" });
  if (ticket.status === "OPEN" || ticket.status === "IN_PROGRESS") {
    transitions.push({
      to: "RESOLVED",
      label: tr("Mark_resolved"),
      variant: ticket.status === "IN_PROGRESS" ? "primary" : "secondary",
    });
  }
  if (ticket.status === "RESOLVED") {
    transitions.push({ to: "CLOSED", label: tr("Close_ticket"), variant: "primary" });
    transitions.push({ to: "IN_PROGRESS", label: tr("Reopen"), variant: "ghost" });
  }
  if (ticket.status === "CLOSED")
    transitions.push({ to: "OPEN", label: tr("Reopen"), variant: "ghost" });

  return (
    <AdminLayout>
      <div className="max-w-4xl space-y-block">
        <PageHeader
          eyebrow={tr("Support")}
          breadcrumbs={[{ label: tr("Support"), href: "/support" }, { label: ticket.ticketNumber }]}
          linkComponent={Link}
          title={ticket.subject}
          dateline={tr("dateline", { opened: date.format(ticket.createdAt), updated: date.format(ticket.updatedAt) })}
          actions={
            <>
              <StatusPill tone={PRIORITY_TONE[ticket.priority] ?? "neutral"}>
                {labels(`priority.${ticket.priority}`)}
              </StatusPill>
              <StatusPill tone={status.tone} dot>
                {labels(`status.${ticket.status}`)}
              </StatusPill>
            </>
          }
        />

        {feedback.replyError === "invalid" && (
          <Surface role="alert" tone="danger" className="p-4">{tr("Enter_a_reply_between_1_and_5_000_characters")}</Surface>
        )}
        {feedback.reply === "recorded" && (
          <Surface role="status" tone="success" className="p-4">{tr("Your_reply_is_recorded_in_the_requester_s_conversation")}</Surface>
        )}

        {/* The three facts a person needs before they read a word of the
            complaint: who filed it, what it is about, and which order it names.
            A CellGrid rather than three bordered boxes — one panel divided by
            hairlines is one object, three cards are three. */}
        <CellGrid cols={{ base: 1, sm: 3 }} density="compact">
          <Stat
            label={tr("Requester")}
            value={`${ticket.user.firstName} ${ticket.user.lastName}`.trim() || ticket.user.email}
            rank="inline"
            icon={User}
            note={`${ticket.user.email} · ${ticket.user.role.replace(/_/g, " ").toLowerCase()}`}
          />
          <Stat
            label={tr("Category")}
            value={labels(`category.${ticket.category}`)}
            rank="inline"
            icon={Tag}
          />
          <Stat
            label={tr("Order_reference")}
            value={ticket.orderRef ?? tr("None_recorded")}
            rank="inline"
            icon={Package}
            note={
              ticket.orderRef ? undefined : tr("The_customer_did_not_attach_an_order_to_this_ticket")
            }
          />
        </CellGrid>

        <Surface rung={2} className="p-4">
          <Eyebrow>{tr("What_the_customer_wrote")}</Eyebrow>
          {/* Recessed, because it is the record being read rather than a control:
              law A holds even where nothing is clickable. `whitespace-pre-wrap`
              keeps the customer's own line breaks — reflowing somebody's
              complaint into one paragraph loses the shape of it. */}
          <FieldWell className="mt-2 p-4">
            <p className="u-body whitespace-pre-wrap text-ink-1">{ticket.description}</p>
          </FieldWell>
        </Surface>

        <Surface rung={2} className="p-4">
          <Eyebrow>{tr("Conversation")}</Eyebrow>
          <Dateline className="mt-2">
            {sharedWithSupplier
              ? tr("Visible_to_supplier", { supplier: (locale === "ar" && ticket.seller?.businessNameAr) || ticket.seller?.businessNameEn || tr("Seller") })
              : tr("Not_visible_to_any_supplier")}
          </Dateline>
          {ticket.replies.length === 0 ? (
            <Dateline className="mt-2">{tr("No_reply_has_been_recorded_yet")}</Dateline>
          ) : (
            <ol className="mt-3 space-y-2">
              {ticket.replies.map((reply) => (
                <li key={reply.id} className="rounded-nested bg-neutral-soft p-3">
                  <p className="u-meta text-ink-3">
                    {reply.authorRole === "PLATFORM" ? tr("Platform_team") : reply.authorRole === "CUSTOMER" ? tr("Customer") : tr("Seller")}
                    {" · "}
                    {date.format(reply.createdAt)} UTC
                  </p>
                  <p className="u-body mt-1 whitespace-pre-wrap text-ink-1">{reply.body}</p>
                </li>
              ))}
            </ol>
          )}
          {ticket.status !== "CLOSED" && (
            <form action={replyToSupportTicket.bind(null, ticket.id)} className="mt-4 border-t border-hairline pt-4">
              <label htmlFor="support-reply" className="u-ui font-medium text-ink-1">{tr("Reply_to_the_requester")}</label>
              <Textarea id="support-reply" name="body" required rows={4} maxLength={5000} className="mt-2" />
              <Button type="submit" variant="secondary" size="sm" className="mt-2">{tr("Send_reply")}</Button>
            </form>
          )}
        </Surface>

        <Surface rung={2} className="flex flex-wrap items-center gap-2 p-4">
          {transitions.map((t) => (
            <form
              key={t.to}
              action={async () => {
                "use server";
                await setTicketStatus(ticket.id, t.to);
              }}
            >
              <Button type="submit" variant={t.variant} size="sm">
                {t.label}
              </Button>
            </form>
          ))}
          <Dateline className="ms-auto">
            {tr("Every_transition_is_written_to_the_audit_stream_with_the_acting_administrator")}
          </Dateline>
        </Surface>
      </div>
    </AdminLayout>
  );
}
