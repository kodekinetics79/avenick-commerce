import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { MessageSquare } from "lucide-react";
import { listBuyerThreads } from "@avenick/database";
import { EmptyState, PageHeader, Surface } from "@avenick/ui";
import { MainLayout } from "@/components/layout/main-layout";
import { b2bFormats } from "@/components/b2b/format";
import { signedInBuyerId } from "@/lib/signed-in-buyer";
import { loginPath } from "@/lib/login-path";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return { title: (await getTranslations("inbox"))("messages.title") };
}

export default async function MessagesPage() {
  const buyerId = await signedInBuyerId();
  if (!buyerId) redirect(loginPath("/account/messages"));
  const locale = await getLocale();
  const isAr = locale === "ar";
  const t = await getTranslations("inbox");
  const f = b2bFormats(locale);
  const threads = await listBuyerThreads(buyerId);

  return (
    <MainLayout>
      <div className="mx-auto max-w-3xl px-4 py-block">
        <PageHeader title={t("messages.title")} description={t("messages.description")} linkComponent={Link} />

        <Surface rung={2} className="overflow-hidden">
          {threads.length === 0 ? (
            <EmptyState
              headline={t("messages.empty")}
              body={t("messages.emptyBody")}
              icon={<MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />}
            />
          ) : (
            <ul>
              {threads.map((thread) => {
                const last = thread.messages[0];
                return (
                  <li key={thread.id} className="border-t border-hairline first:border-t-0">
                    <Link href={`/account/messages/${thread.id}`} className="u-focus u-state-wash block p-4">
                      <span className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="u-ui font-medium text-ink-1">
                          {isAr ? thread.seller.businessNameAr || thread.seller.businessNameEn : thread.seller.businessNameEn}
                        </span>
                        <span className="u-meta text-ink-3">
                          {thread.unreadCount > 0 && (
                            <span className="me-2 font-semibold text-primary-ink">
                              {t("messages.unread", { count: thread.unreadCount })}
                            </span>
                          )}
                          <time dateTime={(last?.createdAt ?? thread.updatedAt).toISOString()}>
                            {f.dateTime(last?.createdAt ?? thread.updatedAt)}
                          </time>
                        </span>
                      </span>
                      <span className="u-meta block text-ink-3">{thread.subject ?? t("messages.general")}</span>
                      {last && (
                        <span className="u-body mt-1 line-clamp-1 block break-words text-ink-2">
                          {last.senderType === "BUYER" && `${t("messages.you")}: `}
                          {last.body}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Surface>
      </div>
    </MainLayout>
  );
}
