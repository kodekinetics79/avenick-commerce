import { cookies } from "next/headers";
import { LOCALE_COOKIE, toIdentityLocale } from "@/app/auth/identity-copy";
import { companyOrderCopy } from "@/app/account/account-copy";
import { OrderHistoryPage } from "@/components/orders/order-history-page";

export async function generateMetadata() {
  const locale = toIdentityLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  return { title: companyOrderCopy(locale).title };
}

export default async function CompanyOrdersPage(props: {
  searchParams: Promise<{ status?: string }>;
}) {
  return <OrderHistoryPage searchParams={props.searchParams} scope="company" />;
}
