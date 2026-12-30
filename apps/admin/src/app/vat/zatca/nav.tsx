import { useTranslations } from "next-intl";
import { FilterTabs } from "@/components/console/chrome";

const SCREENS = [
  ["platform", "/vat/zatca"],
  ["documents", "/vat/zatca/documents"],
  ["sellers", "/vat/zatca/sellers"],
  ["invoices", "/vat/zatca/invoices"],
] as const;

/** The four e-invoicing screens. */
export function ZatcaNav({ current }: { current: (typeof SCREENS)[number][0] }) {
  const t = useTranslations("adminZatca.nav");
  return <FilterTabs label={t("label")} tabs={SCREENS.map(([key, href]) => ({ href, label: t(key), active: key === current }))} />;
}
