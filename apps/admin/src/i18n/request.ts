import { getRequestConfig } from "next-intl/server";
import { cookies } from "next/headers";
import { resolveAdminLocale } from "./locale";

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const locale = resolveAdminLocale(cookieStore.get("AVENICK_LOCALE")?.value);
  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
