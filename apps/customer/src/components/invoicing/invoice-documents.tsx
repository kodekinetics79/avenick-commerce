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
  const copy = locale === "ar" ? ar.einvoicing : en.einvoicing;
  const { date } = b2bFormats(locale);
  return (
    <Surface rung={2} className="p-5">
      <h2 className="u-h3 text-ink-1">{copy.documentsTitle}</h2>
      <ul className="mt-3 space-y-3">
        {documents.map((document) => (
          <li key={document.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
            <div className="min-w-0">
              <p className="u-ui text-ink-1">
                {document.kind === "CREDIT_NOTE" ? copy.creditNote : copy.invoice}{" "}
                <span className="u-mono break-all" dir="ltr">{document.number}</span>
              </p>
              <p className="u-meta text-ink-2">
                {date(document.issuedAt)} · {formatCurrency(Number(document.total), document.currency as SupportedCurrency)}
              </p>
              {document.isTest && <p className="u-meta font-medium text-warning-ink">{copy.test}</p>}
            </div>
            <div className="flex gap-4">
              <Link
                href={`/invoices/${document.taxInvoiceId}/print?document=${document.id}`}
                className={LINK}
                aria-label={copy.viewLabel.replace("{number}", document.number)}
              >
                {copy.view}
              </Link>
              <a
                href={`/api/invoices/${document.taxInvoiceId}/xml?document=${document.id}`}
                className={LINK}
                aria-label={copy.xmlLabel.replace("{number}", document.number)}
              >
                {copy.xml}
              </a>
            </div>
          </li>
        ))}
      </ul>
    </Surface>
  );
}
