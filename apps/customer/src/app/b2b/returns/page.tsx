import { cookies } from "next/headers";
import { accountCopy } from "@/app/account/account-copy";
import { LOCALE_COOKIE, toIdentityLocale } from "@/app/auth/identity-copy";
import ReturnsPage from "@/app/returns/page";

export async function generateMetadata() {
  const locale = toIdentityLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  return { title: accountCopy(locale).returns.title };
}

export const dynamic = "force-dynamic";

export default function CompanyReturnsPage() {
  return ReturnsPage({ searchParams: Promise.resolve({ scope: "company" }) });
}
