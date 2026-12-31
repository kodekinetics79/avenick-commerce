import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { getBuyerThreadStart, MESSAGE_BODY_MAX_LENGTH } from "@avenick/database";
import { Button, EmptyState, PageHeader, Surface, Textarea } from "@avenick/ui";
import { isRecordId } from "@avenick/utils";
import { MainLayout } from "@/components/layout/main-layout";
import { ValidatedForm } from "@/components/b2b/validated-form";
import { signedInBuyerId } from "@/lib/signed-in-buyer";
import { loginPath } from "@/lib/login-path";
import { startThread } from "../actions";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return { title: (await getTranslations("inbox"))("messages.newTitle") };
}

export default async function NewMessagePage(props: {
  searchParams: Promise<{ sellerId?: string; orderId?: string; productId?: string }>;
}) {
  const params = await props.searchParams;
  // Only well-formed ids are carried forward, so the way back from sign-in is
  // built here and never copied from the request.
  const sellerId = isRecordId(params.sellerId) ? params.sellerId : null;
  const orderId = isRecordId(params.orderId) ? params.orderId : null;
  const productId = isRecordId(params.productId) ? params.productId : null;
  const query = new URLSearchParams({
    ...(sellerId && { sellerId }),
    ...(orderId && { orderId }),
    ...(productId && { productId }),
  });
  const buyerId = await signedInBuyerId();
  if (!buyerId) redirect(loginPath(`/account/messages/new?${query}`));

  const start = sellerId ? await getBuyerThreadStart({ buyerId, sellerId, orderId, productId }) : null;
  if (start?.threadId) redirect(`/account/messages/${start.threadId}`);

  const locale = await getLocale();
  const t = await getTranslations("inbox");

  return (
    <MainLayout>
      <div className="mx-auto max-w-3xl px-4 py-block">
        <Link href="/account/messages" className="u-focus u-ui rounded-nested text-primary-ink hover:underline">
          {t("messages.back")}
        </Link>
        {!sellerId || !start ? (
          <EmptyState headline={t("messages.unavailable")} body={t("messages.unavailableBody")} />
        ) : (
          <>
            <PageHeader
              title={t("messages.newTitle")}
              description={[
                locale === "ar" ? start.sellerNameAr || start.sellerName : start.sellerName,
                start.subject,
              ].filter(Boolean).join(" · ")}
              linkComponent={Link}
            />
            <Surface rung={2} className="p-5">
              <ValidatedForm action={startThread.bind(null, { sellerId, orderId, productId })} className="space-y-3">
                <div>
                  <label htmlFor="message-body" className="u-ui mb-1 block font-medium text-ink-1">{t("messages.messageLabel")}</label>
                  <Textarea id="message-body" name="body" required rows={5} maxLength={MESSAGE_BODY_MAX_LENGTH} />
                </div>
                <Button type="submit">{t("messages.send")}</Button>
              </ValidatedForm>
            </Surface>
          </>
        )}
      </div>
    </MainLayout>
  );
}
