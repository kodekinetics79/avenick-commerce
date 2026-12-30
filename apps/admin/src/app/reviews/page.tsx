import { getLocale, getTranslations } from "next-intl/server";
import { MessageSquare } from "lucide-react";
import { listReviewsForModeration } from "@avenick/database";
import { EmptyState, PageHeader, StatusPill, Surface } from "@avenick/ui";
import { AdminLayout } from "@/components/layout/admin-layout";
import { ConsoleSearch, FilterTabs, Pager, queryHref } from "@/components/console/chrome";
import { requireAdminSession } from "@/lib/auth";
import { normalizeSearchParams } from "@/lib/query-params";
import { ReviewControls } from "./review-controls";

export async function generateMetadata() {
  const t = await getTranslations("adminReviewModeration");
  return { title: t("title") };
}

const VISIBILITY = ["all", "visible", "hidden"] as const;

export default async function ReviewsPage(props: {
  searchParams: Promise<{ visibility?: string; rating?: string; q?: string; page?: string }>;
}) {
  const { userId } = await requireAdminSession();
  const t = await getTranslations("adminReviewModeration");
  const locale = await getLocale();
  const params = normalizeSearchParams(await props.searchParams);
  const visibility = VISIBILITY.find((value) => value === params.visibility) ?? "all";
  const rating = ["1", "2", "3", "4", "5"].find((value) => value === params.rating);
  const { rows, total, page, pageSize } = await listReviewsForModeration({
    actorId: userId,
    visibility,
    rating: rating ? Number(rating) : undefined,
    query: params.q,
    page: Number(params.page ?? 1),
  });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const arabic = locale.startsWith("ar");
  // queryHref drops `page`, so a filter change starts again at the first page.
  const href = (next: Record<string, string>) => queryHref("/reviews", params, next);

  return (
    <AdminLayout>
      <div className="space-y-block">
        <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("description")} />

        <div className="flex flex-wrap items-center gap-3">
          <FilterTabs
            label={t("filterVisibility")}
            tabs={VISIBILITY.map((value) => ({
              href: href({ visibility: value }),
              label: t(`visibility.${value}`),
              active: visibility === value,
            }))}
          />
          <FilterTabs
            label={t("filterRating")}
            tabs={["", "5", "4", "3", "2", "1"].map((value) => ({
              href: href({ rating: value }),
              label: value ? t("stars", { rating: value }) : t("anyRating"),
              active: (rating ?? "") === value,
            }))}
          />
        </div>

        <ConsoleSearch
          action="/reviews"
          label={t("searchLabel")}
          placeholder={t("searchPlaceholder")}
          defaultValue={params.q}
          preserve={{ visibility: params.visibility, rating: params.rating }}
          clearHref={href({ q: "" })}
        />

        {rows.length === 0 ? (
          <Surface rung={1}>
            <EmptyState
              glyph={<MessageSquare />}
              eyebrow={t("empty.eyebrow")}
              headline={t("empty.headline")}
              body={t("empty.body")}
            />
          </Surface>
        ) : (
          <ul className="space-y-3">
            {rows.map((review) => {
              const author = [review.user.firstName, review.user.lastName].filter(Boolean).join(" ");
              const product = (arabic && review.product.nameAr) || review.product.nameEn;
              const seller =
                (arabic && review.product.seller.businessNameAr) || review.product.seller.businessNameEn;
              return (
                <Surface as="li" rung={1} key={review.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="u-h3 text-ink-1">{product}</h2>
                      <p className="u-meta text-ink-3">
                        {seller} · {author} · <span dir="ltr">{review.user.email}</span> ·{" "}
                        {date.format(review.createdAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill tone="neutral">{t("stars", { rating: String(review.rating) })}</StatusPill>
                      {review.isVerified && <StatusPill tone="accent">{t("verified")}</StatusPill>}
                      <StatusPill tone={review.hiddenAt ? "danger" : "success"} dot>
                        {t(review.hiddenAt ? "visibility.hidden" : "visibility.visible")}
                      </StatusPill>
                    </div>
                  </div>
                  <div dir="auto" className="space-y-1">
                    {review.title && <p className="u-ui font-medium text-ink-1">{review.title}</p>}
                    <p className="u-ui whitespace-pre-wrap break-words text-ink-2">{review.body}</p>
                  </div>
                  {review.hiddenAt && (
                    <p className="u-meta text-ink-2">
                      {t("hiddenOn", { date: date.format(review.hiddenAt), reason: review.hiddenReason ?? "" })}
                    </p>
                  )}
                  <ReviewControls
                    reviewId={review.id}
                    hidden={Boolean(review.hiddenAt)}
                    subject={t("subject", { author, product })}
                  />
                </Surface>
              );
            })}
          </ul>
        )}

        <Pager
          page={page}
          totalPages={Math.max(1, Math.ceil(total / pageSize))}
          hrefFor={(next) => queryHref("/reviews", params, { page: String(next) })}
          summary={t("count", { count: total })}
        />
      </div>
    </AdminLayout>
  );
}
