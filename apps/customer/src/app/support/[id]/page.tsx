import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { getBuyerSupportTicket, listWithheldSupportTicketIds } from "@avenick/database";
import { Button, PageHeader, StatusPill, Surface, Textarea } from "@avenick/ui";
import { isRecordId } from "@avenick/utils";
import { MainLayout } from "@/components/layout/main-layout";
import { ValidatedForm } from "@/components/b2b/validated-form";
import { b2bFormats } from "@/components/b2b/format";
import { signedInBuyerId } from "@/lib/signed-in-buyer";
import { loginPath } from "@/lib/login-path";
import { replyTicket } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return { title: (await getTranslations("inbox"))("ticket.title") };
}

export default async function SupportTicketPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  if (!isRecordId(id)) notFound();
  // "/support" is public in the middleware, so this page asks for the session itself.
  const userId = await signedInBuyerId();
  if (!userId) redirect(loginPath(`/support/${id}`));
  const ticket = await getBuyerSupportTicket(id, userId);
  if (!ticket) notFound();

  const locale = await getLocale();
  const t = await getTranslations("inbox");
  const f = b2bFormats(locale);
  // Who else reads a reply. A store record stays inside the store, said below.
  const supplierReads = !ticket.storeRecord && ticket.sellerId
    ? (await listWithheldSupportTicketIds({ ticketIds: [ticket.id] })).length === 0
    : false;
  const visibility = ticket.storeRecord ? null : (await getTranslations("supportVisibility"))(supplierReads ? "supplier" : "platformOnly");
  const author = { CUSTOMER: t("messages.you"), SELLER: t("ticket.seller"), PLATFORM: t("ticket.platform") };

  return (
    <MainLayout>
      <div className="mx-auto max-w-3xl px-4 py-block">
        <Link href="/support" className="u-focus u-ui rounded-nested text-primary-ink hover:underline">
          {t("ticket.back")}
        </Link>
        <PageHeader eyebrow={ticket.ticketNumber} title={ticket.subject} linkComponent={Link} />
        <StatusPill tone="neutral">{t(`ticket.status.${ticket.status}`)}</StatusPill>
        {visibility && <p className="u-meta mt-2 text-ink-2">{visibility}</p>}

        <Surface rung={2} className="mt-4 overflow-hidden">
          <ol>
            {[
              // The description is the requester's opening message.
              { id: ticket.id, authorRole: "CUSTOMER" as const, body: ticket.description, createdAt: ticket.createdAt },
              ...ticket.replies,
            ].map((reply) => (
              <li key={reply.id} className="border-t border-hairline p-4 first:border-t-0">
                <p className="u-meta text-ink-3">
                  <span className="font-medium text-ink-1">
                    {/* On a store record every SELLER line is the organisation's, the opening one included. */}
                    {ticket.storeRecord && reply.authorRole !== "PLATFORM" ? author.SELLER : author[reply.authorRole]}
                  </span>{" "}
                  · <time dateTime={reply.createdAt.toISOString()}>{f.dateTime(reply.createdAt)}</time>
                </p>
                <p className="u-body mt-1 whitespace-pre-wrap break-words text-ink-1">{reply.body}</p>
              </li>
            ))}
          </ol>
        </Surface>

        {ticket.canReply ? (
          <ValidatedForm action={replyTicket.bind(null, ticket.id)} className="mt-4 space-y-3">
            {ticket.status === "RESOLVED" && <p className="u-meta text-ink-2">{t("ticket.reopens")}</p>}
            <div>
              <label htmlFor="ticket-reply" className="u-ui mb-1 block font-medium text-ink-1">{t("messages.replyLabel")}</label>
              <Textarea id="ticket-reply" name="body" required rows={4} maxLength={5000} />
            </div>
            <Button type="submit">{t("messages.send")}</Button>
          </ValidatedForm>
        ) : (
          <p className="u-body mt-4 text-ink-2">{ticket.storeRecord ? t("ticket.storeRecord") : t("ticket.closed")}</p>
        )}
      </div>
    </MainLayout>
  );
}
