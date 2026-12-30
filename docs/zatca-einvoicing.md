# ZATCA e-invoicing (Phase 2)

Built, not proven. Nothing has been run against ZATCA's Simulation or Production
environment with a real taxpayer's one-time password (OTP). Do not treat the
integration as working until a Simulation run has passed. ZATCA's developer
sandbox, with invented data, accepted the certificate request and all six
compliance documents; it hands out canned identities and proves nothing about a
real taxpayer. See "What is unproven".

## What it does

- A paid order gets one `TaxInvoice` draft per supplier. A VAT-registered Saudi
  seller supplies its own lines. The platform supplies delivery and the lines of
  unregistered Saudi sellers whose status an admin has verified.
- A signing unit (one per supplier per environment) is created from the screens:
  key and certificate request, compliance certificate, six compliance documents,
  production certificate. The private key and certificate secret are stored
  sealed; no screen or route returns them.
- Simplified invoices (consumer buyers) are issued after payment and reported to
  ZATCA. Standard invoices (company buyers) are issued from the draft by a person
  and sent for clearance. A company buyer sees a standard invoice only once ZATCA
  has cleared it (one exception, below).
- Refunds and cancellations recorded in the app make credit notes. A person can
  also raise a credit note by hand, or correct an issued invoice (credit it in
  full and reissue). Signed documents cannot be deleted or altered; the database
  enforces this.
- A draft that cannot be issued is **held**, with the reason shown. Nothing is
  invented: no VAT number, Arabic name, address field or exemption code.

## Setup

### Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `PII_ENCRYPTION_KEYS`, `PII_ENCRYPTION_ACTIVE_KEY_ID` | every app | Key ring that seals signing keys and certificate secrets. Onboarding is refused without it. Keep old key ids on the ring when rotating: a unit sealed under a removed key can no longer sign and must be onboarded again. |
| `CRON_SECRET` | **the admin project** | The retry job (`/api/cron/zatca`) refuses every call without it, so nothing that failed to send is ever retried. |
| `ZATCA_ALLOW_TEST_ISSUING` | non-production only | `1` lets a sandbox or simulation unit issue documents, marked as tests and numbered `SBX-` or `SIM-`. |

**Never set `ZATCA_ALLOW_TEST_ISSUING` in production.** A real order invoiced by
a test unit stays locked to that test document.

The database migration is additive. The admin project's Vercel build applies it
(`db:deploy:vercel`).

### Platform

In the admin app, under VAT then ZATCA (`/vat/zatca`), complete the platform's
tax profile and connect its unit. Until then delivery and platform-supplied goods
stay held.

### Sellers

1. The seller completes the tax profile at `/invoicing`: VAT and residency
   status, legal names in English and Arabic, VAT and registration numbers,
   national address. The seller's account owner, or staff with the settings
   permission, can do this.
2. To have the platform issue invoices for them automatically, the seller accepts
   the third-party billing agreement in that profile. **Staff with the settings
   permission can accept or withdraw it**, not only the owner. Without it the
   seller issues each invoice from `/invoices`.
3. The owner generates an OTP in ZATCA's Fatoora portal and connects the unit.
   Only the owner can connect, replace or disconnect a unit. The OTP is used once
   and not stored.
4. An admin verifies the status of a seller that is not VAT-registered at
   `/vat/zatca/sellers` before the platform invoices for it.

A customer's order can only be issued automatically if it was paid after the unit
was activated. Older orders are issued by hand.

## Sending and retries

- Documents are sent when they are signed, waiting at most 10 seconds.
- Anything unsent is retried by the cron job in `apps/admin/vercel.json`, which
  runs **once a day** (03:00 UTC), and by the retry buttons. A simplified invoice
  must reach ZATCA within 24 hours of issue, so a failed first send **can miss
  that window, and nothing alerts anyone**. It is marked late and still sent.
  Watch the queue at `/vat/zatca/documents`, or run the job more often.
- A 401 or 403 suspends the unit and writes `[zatca] ALERT` to the server log.
- A rejected document keeps its number and its place in the chain. Its invoice
  reopens as a draft.
- **303 exception:** when ZATCA has clearance switched off for standard invoices,
  the document is reported instead. A non-test standard document reported this
  way counts as accepted and is shown to the buyer with **our** signed XML and
  QR code, not ZATCA's.

## Limits

- Refunds made outside the app must be recorded in it, or credited by hand. An
  unrecorded refund has no credit note.
- A seller whose VAT status is unknown can still sell. Their invoices are held.
- Commission and fee invoices from the platform to sellers are **not built**.
- Debit notes are not built (only the compliance check signs one).
- Only the 15% standard rate. Orders delivered outside Saudi Arabia or priced in
  another currency are held. Non-resident sellers are held.
- Orders paid before the VAT split was saved on each line stay held.
- On a discounted order, the per-line VAT and total on the rendered invoice are
  after that line's discount. The XML states each line before discount with one
  document-level allowance, so those per-line figures differ. Document totals
  agree.
- Logo upload is not offered. Named print page sizes are not supported by Safari
  or Firefox.

## What is unproven

Nothing below is settled until a Simulation run with a real taxpayer OTP passes.

- That ZATCA's Simulation and Production environments accept our signature, QR
  code and certificate request. The offline SDK (3.0.8) checks the XML schema and
  business rules; it does not confirm the signature or the current nine-tag QR,
  and it rejects a QR over 500 characters, which a long seller name produces.
- Clearance and reporting with a real production certificate. The sandbox's
  canned one is refused for our documents.
- Renewal (a new OTP and key), and whether an old certificate stops working when
  the new one is issued.
- How ZATCA answers a duplicate submission (409 and 208 handling comes from
  secondary sources).
- Scanning the printed QR code with a phone.
- Legal points, which a tax adviser has to confirm: whether the platform is the
  deemed supplier for unregistered resident sellers (the build assumes so),
  third-party billing for software-issued invoices, where the data and keys must
  be stored, and record retention (at least six years is assumed).

Deemed-supplier starting points, not read by anyone on this project:

- https://www.vatupdate.com/2026/01/02/saudi-arabia-clarifies-vat-deemed-supplier-rules-for-electronic-marketplaces/
- https://zatca.gov.sa/en/HelpCenter/guidelines/Documents/Amendments-to-the-Implementing-Regulation-of-%28VAT%29.PDF
