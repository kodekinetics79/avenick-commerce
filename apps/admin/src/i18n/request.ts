import { getRequestConfig } from "next-intl/server";
import { cookies } from "next/headers";
import { withZatcaMessages } from "@avenick/utils/zatca-messages";
import { resolveAdminLocale } from "./locale";

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const locale = resolveAdminLocale(cookieStore.get("AVENICK_LOCALE")?.value);
  const messages = (await import(`../../messages/${locale}.json`)).default;
  return {
    locale,
    // The invoicing words shared with the seller portal; the admin's own replace them.
    messages: { ...messages, adminZatca: withZatcaMessages(messages.adminZatca, locale) },
  };
});
