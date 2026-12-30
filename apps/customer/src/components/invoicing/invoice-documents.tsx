import Link from "next/link";
import type { BuyerDocument } from "@avenick/database";
import { Surface } from "@avenick/ui";
import { formatCurrency, type SupportedCurrency } from "@avenick/utils";
import { b2bFormats } from "@/components/b2b/format";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";

const LINK = "u-focus u-meta rounded-nested font-medium text-primary-ink hover:underline";

/** The invoices and credit notes a buyer may print and download. Nothing is shown when there are none. */
export function InvoiceDocuments({ locale, documents }: { locale: string; documents: BuyerDocument[] }) {
  if (documents.length === 0) return null;
  const language = locale === "ar" ? "ar" : "en";
  const copy = language === "ar" ? ar.einvoicing : en.einvoicing;
  // The day the invoice itself is dated.
  const { date } = b2bFormats(locale, "Asia/Riyadh");
  return (
    <Surface rung={2} className="p-5">
      <h2 className="u-h3 text-ink-1">{copy.documentsTitle}</h2>
      <ul className="mt-3 space-y-3">
        {documents.map((document) => {
          const supplier = language === "ar" ? document.supplierNameAr : document.supplierNameEn;
          // Replaced by function, so that a `$` in a name is only a `$`.
          const label = (text: string) => text.replace("{number}", () => document.number).replace("{supplier}", () => supplier);
          return (
            <li key={document.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
              <div className="min-w-0">
                <p className="u-ui text-ink-1">
                  {document.kind === "CREDIT_NOTE" ? copy.creditNote : copy.invoice}{" "}
                  <span className="u-mono break-all" dir="ltr">{document.number}</span>
                </p>
                <p className="u-meta break-words text-ink-2" dir="auto">{supplier}</p>
                <p className="u-meta text-ink-2">
                  {date(document.issuedAt)} · {formatCurrency(Number(document.total), document.currency as SupportedCurrency, language)}
                </p>
                {document.isTest && <p className="u-meta font-medium text-warning-ink">{copy.test}</p>}
              </div>
              <div className="flex gap-4">
                <Link
                  href={`/invoices/${document.taxInvoiceId}/print?document=${document.id}`}
                  className={LINK}
                  aria-label={label(copy.viewLabel)}
                >
                  {copy.view}
                </Link>
                <a
                  href={`/api/invoices/${document.taxInvoiceId}/xml?document=${document.id}`}
                  className={LINK}
                  aria-label={label(copy.xmlLabel)}
                >
                  {copy.xml}
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </Surface>
  );
}
