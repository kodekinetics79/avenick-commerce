import { Surface } from "@avenick/ui";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";

/**
 * The invoice numbers recorded against an order. Nothing signs or submits to
 * ZATCA (docs/zatca-einvoicing.md), so they are never presented as tax invoices.
 * Nothing is shown for an order with no numbered record.
 */
export function TaxInvoiceReferences({ locale, numbers }: { locale: string; numbers: string[] }) {
  if (numbers.length === 0) return null;
  const copy = locale === "ar" ? ar.einvoicing : en.einvoicing;
  return (
    <Surface rung={2} className="p-5">
      <h2 className="u-h3 text-ink-1">{copy.referencesTitle}</h2>
      <p className="u-meta mt-2 text-ink-2">{copy.notConnected}</p>
      <ul className="mt-3 space-y-2">
        {numbers.map((number) => (
          <li key={number} className="u-mono u-ui break-all text-ink-1" dir="ltr">
            {number}
          </li>
        ))}
      </ul>
    </Surface>
  );
}
