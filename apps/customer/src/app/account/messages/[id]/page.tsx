import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { getBuyerThread, markBuyerThreadRead, MESSAGE_BODY_MAX_LENGTH } from "@avenick/database";
import { Button, PageHeader, Surface, Textarea } from "@avenick/ui";
import { isRecordId } from "@avenick/utils";
import { MainLayout } from "@/components/layout/main-layout";
import { ValidatedForm } from "@/components/b2b/validated-form";
import { b2bFormats } from "@/components/b2b/format";
import { signedInBuyerId } from "@/lib/signed-in-buyer";
import { loginPath } from "@/lib/login-path";
import { replyThread } from "../actions";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return { title: (await getTranslations("inbox"))("messages.title") };
}

export default async function MessageThreadPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  if (!isRecordId(id)) notFound();
  const buyerId = await signedInBuyerId();
  if (!buyerId) redirect(loginPath(`/account/messages/${id}`));
  const thread = await getBuyerThread(id, buyerId);
  if (!thread) notFound();
  if (thread.messages.some((message) => message.senderType === "SELLER" && !message.isRead)) {
    await markBuyerThreadRead(id, buyerId);
  }

  const locale = await getLocale();
  const t = await getTranslations("inbox");
  const f = b2bFormats(locale);
  const sellerName = locale === "ar" ? thread.seller.businessNameAr || thread.seller.businessNameEn : thread.seller.businessNameEn;

  return (
    <MainLayout>
      <div className="mx-auto max-w-3xl px-4 py-block">
        <Link href="/account/messages" className="u-focus u-ui rounded-nested text-primary-ink hover:underline">
          {t("messages.back")}
        </Link>
        <PageHeader title={sellerName} description={thread.subject ?? t("messages.general")} linkComponent={Link} />

        <Surface rung={2} className="overflow-hidden">
          <ol>
            {thread.messages.map((message) => (
              <li key={message.id} className="border-t border-hairline p-4 first:border-t-0">
                <p className="u-meta text-ink-3">
                  <span className="font-medium text-ink-1">
                    {message.senderType === "BUYER" ? t("messages.you") : sellerName}
                  </span>{" "}
                  · <time dateTime={message.createdAt.toISOString()}>{f.dateTime(message.createdAt)}</time>
                </p>
                <p className="u-body mt-1 whitespace-pre-wrap break-words text-ink-1">{message.body}</p>
              </li>
            ))}
          </ol>
        </Surface>

        {thread.isOpen ? (
          <ValidatedForm action={replyThread.bind(null, thread.id)} className="mt-4 space-y-3">
            <div>
              <label htmlFor="reply-body" className="u-ui mb-1 block font-medium text-ink-1">{t("messages.replyLabel")}</label>
              <Textarea id="reply-body" name="body" required rows={4} maxLength={MESSAGE_BODY_MAX_LENGTH} />
            </div>
            <Button type="submit">{t("messages.send")}</Button>
          </ValidatedForm>
        ) : (
          <p className="u-body mt-4 text-ink-2">{t("messages.closed")}</p>
        )}
      </div>
    </MainLayout>
  );
}
