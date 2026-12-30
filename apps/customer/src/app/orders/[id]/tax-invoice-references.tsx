import { Surface } from "@avenick/ui";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";

export type InvoiceReference = {
  id: string;
  invoiceNo: string | null;
  creditNotes: Array<{ id: string; creditNoteNo: string }>;
};

/**
 * The invoices and credit notes issued for an order, each with its XML file.
 * Nothing signs or submits to ZATCA (docs/zatca-einvoicing.md), and the card
 * says so. Nothing is shown for an order with no numbered invoice.
 */
export function TaxInvoiceReferences({ locale, invoices }: { locale: string; invoices: InvoiceReference[] }) {
  const numbered = invoices.filter((invoice) => invoice.invoiceNo);
  if (numbered.length === 0) return null;
  const copy = locale === "ar" ? ar.einvoicing : en.einvoicing;
  const link = "u-focus u-mono break-all rounded-nested text-primary-ink hover:underline";
  return (
    <Surface rung={2} className="p-5">
      <h2 className="u-h3 text-ink-1">{copy.referencesTitle}</h2>
      <p className="u-meta mt-2 text-ink-2">{copy.notConnected}</p>
      <ul className="mt-3 space-y-2">
        {numbered.map((invoice) => (
          <li key={invoice.id} className="u-ui text-ink-1">
            <a
              href={`/api/invoices/${invoice.id}/xml`}
              className={`${link} font-medium`}
              aria-label={`${copy.downloadInvoiceXml} ${invoice.invoiceNo}`}
              dir="ltr"
            >
              {invoice.invoiceNo}
            </a>
            {invoice.creditNotes.length > 0 && (
              <ul className="mt-1 space-y-1 ps-4">
                {invoice.creditNotes.map((note) => (
                  <li key={note.id} className="u-meta text-ink-2">
                    {copy.creditNote}{" "}
                    <a href={`/api/credit-notes/${note.id}/xml`} className={link} dir="ltr">
                      {note.creditNoteNo}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </Surface>
  );
}
