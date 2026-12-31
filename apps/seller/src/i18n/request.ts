import { getRequestConfig } from "next-intl/server";
import { cookies } from "next/headers";
import { withZatcaMessages } from "@avenick/utils/zatca-messages";

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const locale = cookieStore.get("AVENICK_LOCALE")?.value ?? "en";
  const messages = (await import(`../../messages/${locale}.json`)).default;
  return {
    locale,
    // The invoicing words shared with the admin portal.
    messages: { ...messages, sellerInvoicing: withZatcaMessages(messages.sellerInvoicing, locale) },
  };
});
