# ZATCA e-invoicing: not connected

The platform does not issue tax invoices. When an order is paid,
`ensureSellerInvoiceDrafts` (packages/database/src/services/zatca-invoices.ts)
writes one `TaxInvoice` draft per supplier: amounts, lines and buyer/seller
snapshots, with no invoice number, XML, hash, QR code or issue date. Nothing
moves a draft further. The seller, buyer and admin screens say so.

## Open question for a tax adviser (unverified)

Is the platform the deemed supplier for some orders? Search summaries of
secondary sources say that, from 1 January 2026, amended Article 47(3) of the
KSA VAT Implementing Regulations generally makes an electronic marketplace the
deemed supplier for non-resident suppliers and for resident suppliers that are
not VAT-registered. If so, the platform would have to issue the invoice for
those sales, and "ask the supplier" would be the wrong instruction to the buyer.

Nobody on this project has read the regulation or the guideline, so treat this
as a lead to confirm, not as fact. Starting points, not opened:

- https://www.vatupdate.com/2026/01/02/saudi-arabia-clarifies-vat-deemed-supplier-rules-for-electronic-marketplaces/
- https://zatca.gov.sa/en/HelpCenter/guidelines/Documents/Amendments-to-the-Implementing-Regulation-of-%28VAT%29.PDF

Get the answer before relying on the buyer or seller notices, and before
designing who signs.

## What already exists

- Tables `TaxInvoice` and `SellerZatcaConfiguration`.
- `markZatcaInvoiceReady`: stores externally signed XML, hash, QR code and ICV,
  and advances the seller's hash chain. It has no caller.
- `submitZatcaInvoice`: sends a READY invoice to clearance (B2B) or reporting
  (B2C) with the credential named by the seller's `credentialReference`, read
  from the `ZATCA_CREDENTIALS_JSON` secret. It has no caller.
- XML download routes, which serve only signed invoices that ZATCA accepted.

## Needed to connect it

From the owner and each VAT-registered Saudi supplier:

1. A decision on who issues the invoice. The code treats each supplier as the
   legal supplier of its lines; see the open question below. If the platform
   issues on a supplier's behalf, that needs a written third-party billing
   agreement; confirm with a tax adviser.
2. Each supplier's VAT number, CR number and national address, complete and
   checked. Company buyers need the same details for standard invoices.
3. Onboarding per supplier: a one-time password from the Fatoora portal, a key
   pair and CSR for the signing unit, the compliance CSID, the compliance
   checks, then the production CSID. Never put keys or secrets in the repository
   or the database.

Engineering:

4. A signer service outside the web process that holds the private keys, builds
   the UBL 2.1 XML, and produces the signature, invoice hash, previous-hash
   chain, ICV and TLV QR code. Do not stub or fake any of these.
5. A way to create and enable `SellerZatcaConfiguration` rows, and
   `ZATCA_CREDENTIALS_JSON` set as a deployment secret
   (`{"<credentialReference>":{"username":"...","secret":"..."}}`).
6. A worker that calls the signer, then `markZatcaInvoiceReady`, then
   `submitZatcaInvoice`, with retries for FAILED and an alert for REJECTED.
   Simplified invoices must be reported within 24 hours of issue; standard
   invoices must be cleared before the buyer receives them.
7. Storage of the cleared XML that ZATCA returns for standard invoices.
   `submitZatcaInvoice` keeps the response but does not replace `signedXml`,
   which is what the download routes serve.
8. Credit and debit notes for refunds, returns and price changes. None exist.
9. A buyer copy (PDF/A-3 or printable view with the QR code) and retention for
   the statutory period.
10. A full run in the ZATCA sandbox and simulation environments before
    production.

Suppliers outside Saudi Arabia are refused by `submitZatcaInvoice`; their
countries' rules are a separate decision.

## After connecting

Remove the "not connected" notices: `sellerRelations.invoices.notConnected` and
`issueYourself` (seller), `adminCommerce.vat.invoices.notConnected` (admin),
`billing.einvoicing.notConnected` and `einvoicing.notConnected` (buyer), and the
seller reports wording in `sellerOps.reports`. Until a supplier is enabled, its
records are still drafts, so key the notices to that, not to a global switch.
