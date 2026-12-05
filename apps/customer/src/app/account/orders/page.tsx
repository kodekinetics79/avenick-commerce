import { cookies } from "next/headers";
import { LOCALE_COOKIE, toIdentityLocale } from "@/app/auth/identity-copy";
import { accountCopy } from "@/app/account/account-copy";
import { OrderHistoryPage } from "@/components/orders/order-history-page";

export async function generateMetadata() {
  const locale = toIdentityLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  return { title: accountCopy(locale).orders.title };
}

export default async function PersonalOrdersPage(props: {
  searchParams: Promise<{ status?: string }>;
}) {
  return <OrderHistoryPage searchParams={props.searchParams} scope="individual" />;
}
