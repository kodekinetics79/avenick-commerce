# ZATCA e-invoicing: not connected

Nothing is sent to ZATCA. When an order is paid, `ensureSellerInvoiceDrafts`
(packages/database/src/services/zatca-invoices.ts) writes one `TaxInvoice` draft
per supplier: amounts, lines and buyer/seller snapshots, with no invoice number,
XML, hash, QR code or issue date. A draft can be issued only when the supplier
has a complete `ZatcaTaxProfile` and an active `ZatcaUnit`. No screen or route
creates a signing unit yet, so every record is still a draft, and the seller,
buyer and admin screens say so.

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

- Tables `TaxInvoice`, `ZatcaTaxProfile`, `ZatcaUnit`, `ZatcaDocument` and the
  older `SellerZatcaConfiguration`, which nothing writes.
- The UBL 2.1 builder, signer, hash, QR code and certificate request
  (packages/database/src/zatca/). Private keys are stored sealed with the
  `PII_ENCRYPTION_KEYS` key ring.
- The supplier tax profile and the rules for who supplies each line
  (services/zatca-profile.ts).
- Issuing with the per-unit counter and hash chain, draft editing, credit notes
  for cancelled and refunded orders and correction of an issued invoice
  (services/zatca-issuance.ts). Simplified invoices are issued after payment,
  and credit notes after a refund, without blocking either. Nothing is signed
  in a seller's name, except by the seller's own user, until the seller accepts
  platform invoicing; accepting makes the credit notes that were waiting. An
  order paid before its unit was activated is left for a person to issue. A
  credit note cannot be made by hand while a refund is still owed its own.
- `redraftOrder` groups an order again, only for drafts with no document. It runs
  after a seller's VAT answer changes or is verified, and for drafts written
  before supplier keys existed. Lines already on a platform draft stay there. A
  line with no Arabic name at checkout takes the product's Arabic name.
- Goods that fall to the platform after its invoice for the order is signed get a
  platform row of their own, one per seller (`PLATFORM:<sellerId>`), signed with
  the platform's unit. The delivery fee stays on the first platform row.
- XML download routes, which serve only signed invoices that ZATCA accepted.

Issuing needs a PRODUCTION unit. `ZATCA_ALLOW_TEST_ISSUING=1` also allows a
sandbox or simulation unit; its documents are marked as tests and numbered with
`SBX-` or `SIM-`.

## Still needed

From the owner and each VAT-registered Saudi supplier:

1. A decision on who issues the invoice. The code treats a VAT-registered Saudi
   supplier as the legal supplier of its lines, and the platform as the supplier
   of delivery and of the lines of unregistered Saudi suppliers whose status an
   admin has verified; see the open question above. If the platform issues on a
   supplier's behalf, that needs a written third-party billing agreement;
   confirm with a tax adviser.
2. Each supplier's VAT number, CR number and national address, complete and
   checked. Company buyers need the same details for standard invoices.
3. Onboarding per supplier: a one-time password from the Fatoora portal, the
   compliance CSID, the compliance checks, then the production CSID. Never put
   keys or secrets in the repository.

Engineering:

4. The screens and routes for the tax profile, signing unit and invoices.
5. Clearance (standard) and reporting (simplified), with retries and an alert
   for rejections. Simplified invoices must be reported within 24 hours of
   issue; standard invoices must be cleared before the buyer receives them.
6. Storage of the cleared XML that ZATCA returns for standard invoices.
7. A retry for drafts or credit notes that failed; today the reason is saved in
   `holdReason`.
8. A buyer copy (PDF/A-3 or printable view with the QR code) and retention for
   the statutory period.
9. A full run in the ZATCA sandbox and simulation environments before
   production.

Debit notes do not exist. Orders delivered outside Saudi Arabia or priced in
another currency are held; their countries' rules are a separate decision.

## After connecting

Remove the "not connected" notices: `sellerRelations.invoices.notConnected` and
`issueYourself` (seller), `adminCommerce.vat.invoices.notConnected` (admin),
`billing.einvoicing.notConnected` and `einvoicing.notConnected` (buyer), and the
seller reports wording in `sellerOps.reports`. Until a supplier is enabled, its
records are still drafts, so key the notices to that, not to a global switch.
