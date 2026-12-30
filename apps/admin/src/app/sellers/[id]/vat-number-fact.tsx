import { useTranslations } from "next-intl";
import { Eyebrow } from "@avenick/ui";

/** The VAT number the approval decision rests on: it decides whether a VAT certificate is required. */
export function VatNumberFact({ vatNumber }: { vatNumber: unknown }) {
  const t = useTranslations("adminReview.vat");
  const value = typeof vatNumber === "string" ? vatNumber.trim() : "";
  return (
    <div className="min-w-0">
      <Eyebrow>{t("label")}</Eyebrow>
      <p className={value ? "u-ui u-mono mt-1 text-ink-1" : "u-ui mt-1 text-ink-2"}>{value || t("notRecorded")}</p>
    </div>
  );
}
