import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Bell } from "lucide-react";
import { listNotifications } from "@avenick/database";
import { Button, EmptyState, PageHeader, Surface } from "@avenick/ui";
import { MainLayout } from "@/components/layout/main-layout";
import { b2bFormats } from "@/components/b2b/format";
import { signedInBuyerId } from "@/lib/signed-in-buyer";
import { loginPath } from "@/lib/login-path";
import { markAllRead, markRead } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return { title: (await getTranslations("inbox"))("notifications.title") };
}

export default async function NotificationsPage(props: { searchParams: Promise<{ page?: string }> }) {
  const buyerId = await signedInBuyerId();
  if (!buyerId) redirect(loginPath("/account/notifications"));
  const locale = await getLocale();
  const isAr = locale === "ar";
  const t = await getTranslations("inbox");
  const f = b2bFormats(locale);
  const { items, unread, page, pageCount } = await listNotifications(buyerId, Number((await props.searchParams).page));

  return (
    <MainLayout>
      <div className="mx-auto max-w-3xl px-4 py-block">
        <PageHeader title={t("notifications.title")} description={t("notifications.unread", { count: unread })} linkComponent={Link} />

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <Link href="/account/messages" className="u-focus u-ui rounded-nested font-medium text-primary-ink hover:underline">
            {t("messages.title")}
          </Link>
          {unread > 0 && (
            <form action={markAllRead}>
              <Button type="submit" variant="secondary">{t("notifications.markAll")}</Button>
            </form>
          )}
        </div>

        <Surface rung={2} className="overflow-hidden">
          {items.length === 0 ? (
            <EmptyState
              headline={t("notifications.empty")}
              body={t("notifications.emptyBody")}
              icon={<Bell className="h-3.5 w-3.5" aria-hidden="true" />}
            />
          ) : (
            <ul>
              {items.map((item) => (
                <li key={item.id} className="border-t border-hairline p-4 first:border-t-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 id={`notice-${item.id}`} className="u-ui font-medium text-ink-1">
                      {isAr ? item.titleAr : item.titleEn}
                    </h2>
                    <p className="u-meta text-ink-3">
                      {!item.isRead && <span className="me-2 font-semibold text-primary-ink">{t("notifications.new")}</span>}
                      <time dateTime={item.createdAt.toISOString()}>{f.dateTime(item.createdAt)}</time>
                    </p>
                  </div>
                  <p className="u-body mt-1 break-words text-ink-2">{isAr ? item.bodyAr : item.bodyEn}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-4">
                    {item.href && (
                      <Link
                        href={item.href}
                        aria-describedby={`notice-${item.id}`}
                        className="u-focus u-ui rounded-nested font-medium text-primary-ink hover:underline"
                      >
                        {t("notifications.open")}
                      </Link>
                    )}
                    {!item.isRead && (
                      <form action={markRead.bind(null, item.id)}>
                        <button
                          type="submit"
                          aria-describedby={`notice-${item.id}`}
                          className="u-focus u-ui rounded-nested text-ink-2 hover:underline"
                        >
                          {t("notifications.markRead")}
                        </button>
                      </form>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Surface>

        {pageCount > 1 && (
          <nav aria-label={t("notifications.pages")} className="mt-4 flex justify-between gap-3">
            {page > 1 ? (
              <Link href={`/account/notifications?page=${page - 1}`} className="u-focus u-ui rounded-nested text-primary-ink hover:underline">
                {t("notifications.newer")}
              </Link>
            ) : <span />}
            {page < pageCount && (
              <Link href={`/account/notifications?page=${page + 1}`} className="u-focus u-ui rounded-nested text-primary-ink hover:underline">
                {t("notifications.older")}
              </Link>
            )}
          </nav>
        )}
      </div>
    </MainLayout>
  );
}
