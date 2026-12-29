import { getRequestConfig } from "next-intl/server";
import { cookies } from "next/headers";

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  // The cookie is visitor input and it names a file below, so only the two
  // catalogues that exist are ever accepted.
  const locale = cookieStore.get("AVENICK_LOCALE")?.value === "ar" ? "ar" : "en";

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
