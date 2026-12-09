/**
 * The B2B buyer suite's message catalogue — every user-visible string in
 * apps/customer/src/app/b2b/**, in both languages.
 *
 * WHY IT LIVES HERE RATHER THAN IN messages/{en,ar}.json
 * ------------------------------------------------------
 * It should live there, under a `b2b` namespace, and the keys below are already
 * shaped for exactly that fold: they are flat dotted paths, which is precisely
 * what next-intl produces when you nest an object. `t("dash.open.title")` here
 * becomes `useTranslations("b2b")("dash.open.title")` there, with no other edit
 * to any page. The catalogue is a separate module only because the shared
 * message tree is written by several tracks at once and a concurrent write to
 * one JSON file silently drops another track's namespace.
 *
 * See the cross-track request in the handover note: fold `B2B_MESSAGES.en` into
 * messages/en.json under `"b2b"`, `B2B_MESSAGES.ar` into messages/ar.json,
 * then replace `getB2BT()` with `getTranslations("b2b")`.
 *
 * THE ARABIC IS NOT A TRANSLATION OF THE ENGLISH.
 * Procurement Arabic has its own settled vocabulary — أمر شراء, طلب عرض سعر,
 * الحد الائتماني, أعمار الديون — and a literal rendering of the English reads
 * as software nobody in the Gulf wrote. Where a sentence carries provenance
 * (what a figure is drawn from, and why two currencies are not added together)
 * the Arabic states the same fact in the same register rather than transliterating
 * the English clause order.
 *
 * NO STRING HERE MAY CLAIM ANYTHING THE DATABASE DOES NOT HOLD. Several of these
 * sentences exist specifically to state a limit — that a window is 100 rows, that
 * no exchange rate exists, that no alert is sent when a quote lands. Those are
 * the sentences that make the figures trustworthy; do not "tighten" them away.
 */

const en = {
  /* ── The shell ──────────────────────────────────────────────────────────── */
  "shell.workspace": "Buyer workspace",
  "shell.forBusiness": "{platform} for Business",
  "shell.newRfq": "New RFQ",
  "shell.newRfqFull": "Raise a request for quotation",
  "shell.nav": "Business portal",

  /* ── Tab titles ─────────────────────────────────────────────────────────────
     A tab title is a user-visible string like any other, and it is the one a
     reader keeps after they leave the page: the history entry, the bookmark and
     the tab strip. `export const metadata` is a STATIC export and cannot read a
     cookie, so every page in this suite is `generateMetadata` instead. Most
     titles reuse the page's own H1 key; only these two have no heading to
     borrow, because their pages are headed by a company name. */
  "meta.register": "Register your business",
  "meta.company": "Company profile",
  "meta.companyComplete": "Complete company profile",

  /* ── Company profile completion ───────────────────────────────────────── */
  "companyComplete.eyebrow": "Company onboarding",
  "companyComplete.title": "Complete {company}",
  "companyComplete.status": "Information needed",
  "companyComplete.description":
    "Confirm the company’s legal details. Submitting sends the profile to the platform administrator for verification; it does not activate purchasing yet.",
  "companyComplete.back": "Back to account status",
  "companyComplete.field.nameEn": "Legal company name (English)",
  "companyComplete.field.nameAr": "Legal company name (Arabic) — optional",
  "companyComplete.field.cr": "Commercial registration number",
  "companyComplete.field.vat": "VAT number — optional",
  "companyComplete.field.industry": "Industry",
  "companyComplete.field.size": "Company size",
  "companyComplete.field.country": "Country",
  "companyComplete.field.city": "City",
  "companyComplete.submit": "Submit for verification",
  "companyComplete.submitting": "Submitting…",
  "companyComplete.error.network": "The portal could not reach the server. Try again.",
  "companyComplete.industry.industrial": "Industrial supplies",
  "companyComplete.industry.electronics": "Electronics",
  "companyComplete.industry.office": "Office supplies",
  "companyComplete.industry.safety": "Safety & PPE",
  "companyComplete.industry.food": "Food & hospitality",
  "companyComplete.industry.building": "Building materials",
  "companyComplete.industry.healthcare": "Healthcare",
  "companyComplete.industry.retail": "Retail",
  "companyComplete.industry.manufacturing": "Manufacturing",
  "companyComplete.industry.technology": "Technology",
  "companyComplete.industry.other": "Other",
  "companyComplete.size.micro": "Micro (1–9)",
  "companyComplete.size.small": "Small (10–49)",
  "companyComplete.size.medium": "Medium (50–249)",
  "companyComplete.size.large": "Large (250–999)",
  "companyComplete.size.enterprise": "Enterprise (1,000+)",

  "nav.group.working": "Working",
  "nav.group.money": "Money",
  "nav.group.administration": "Administration",
  "nav.overview": "Overview",
  "nav.approvals": "Approvals",
  "nav.quotes": "Quotes",
  "nav.purchaseOrders": "Purchase Orders",
  "nav.orders": "Company Orders",
  "nav.returns": "Returns",
  "nav.lists": "Requisition Lists",
  "nav.billing": "Billing & Invoices",
  "nav.analytics": "Spend Analytics",
  "nav.policies": "Approval Policies",
  "nav.team": "Team & Roles",
  "nav.addresses": "Delivery Sites",
  "nav.company": "Company",
  /* Marks a destination this reader may open but not change — see
     ./nav-access.ts. It is the accessible name of the badge as well as its
     tooltip, so the link is announced as "Team & Roles, view only". */
  "nav.viewOnly": "View only",

  /* ── Shared vocabulary ──────────────────────────────────────────────────── */
  "common.notRecorded": "Not recorded",
  "common.notSet": "Not set",
  "common.unknown": "Unknown",
  "common.unlimited": "Unlimited",
  "common.unassigned": "Unassigned",
  "common.none": "—",
  "common.you": "(you)",
  "common.remove": "Remove",
  "common.cancel": "Cancel",
  "common.approve": "Approve",
  "common.reject": "Reject",
  "common.currency": "Currency",
  "common.total": "Total",
  "common.status": "Status",
  "common.actions": "Actions",
  "common.department": "Department",
  "common.noCompany.eyebrow": "No company context",
  "common.noCompany.headline": "This session is not attached to an active company account.",
  "common.noCompany.body":
    "The buyer workspace belongs to a company rather than to a person. Sign in with an active company membership to open it.",
  "common.noCompany.action": "Register a business",
  "common.readFailure.eyebrow": "Could not read the company’s records",
  "common.readFailure.headline": "This workspace is signed in, but its records did not load.",
  "common.readFailure.body":
    "Your company membership was recognised. Reload the page to try the read again; a failed read is not evidence that the account is missing.",
  "common.readFailure.retry": "Reload this page",
  "common.browseCatalogue": "Browse the catalogue",

  /* ── Money: the register ────────────────────────────────────────────────── */
  "money.byCurrency": "By currency",
  "money.noConversion":
    "Each amount is shown in the currency it was recorded in. The platform holds no exchange rates, so these are separate facts and never one total.",
  "money.nothingRecorded": "Nothing recorded",
  "money.readAs":
    "Recorded without a currency · read as {currency}, this company's jurisdiction currency",

  /* ── Dashboard ──────────────────────────────────────────────────────────── */
  "dash.eyebrow": "Overview",
  "dash.spatial.eyebrow": "Interactive procurement",
  "dash.spatial.badge": "3D preview",
  "dash.spatial.title": "Explore an assembly by SKU",
  "dash.spatial.body":
    "Select a part number in the standard SKU list and see the matching component highlighted in the 3D assembly. The list remains the authoritative buying path.",
  "dash.spatial.action": "Open spatial explorer",
  "dash.desk.eyebrow": "Open now",
  "dash.desk.heading": "What is open on this company's desk",
  "dash.desk.basis":
    "Counts this company's purchase orders awaiting approval and its requests for quotation still open. These are the company's queues, not the viewer's.",
  "dash.desk.clear.headline": "Nothing is waiting on this company.",
  "dash.desk.clear.body":
    "No purchase order is held for approval and no request for quotation is still open. A queue that vanishes when it empties leaves you unsure whether it ran, so it stays here and says so.",
  "dash.desk.clear.action": "Raise a request for quotation",
  "dash.queue.approvals.one": "purchase order awaiting approval",
  "dash.queue.approvals.other": "purchase orders awaiting approval",
  "dash.queue.approvals.note": "Held for an approver or admin at your company.",
  "dash.queue.rfqs.one": "open request for quotation",
  "dash.queue.rfqs.other": "open requests for quotation",
  "dash.queue.rfqs.note":
    "No alert is sent when a supplier prices one, so checking the quote list is the buyer's job.",
  "dash.lifetimeSpend": "Lifetime spend",
  "dash.lifetimeSpend.basis":
    "Paid order totals as recorded, each in its own currency · no conversion applied",
  "dash.creditLimit": "Credit limit",
  "dash.creditLimit.basis": "Read in {currency}, this company's jurisdiction currency",
  "dash.ordersToDate": "Orders to date",
  "dash.teamMembers": "Team members",
  "dash.recentOrders": "Recent orders",
  "dash.allOrders": "All orders",
  "dash.col.order": "Order",
  "dash.col.placed": "Placed",
  "dash.orders.empty.eyebrow": "Nothing recorded",
  "dash.orders.empty.headline": "No order has been placed by this company yet.",
  "dash.orders.empty.body":
    "Orders raised from the catalogue, or from a quote this company accepted, are listed here newest first.",
  "dash.orders.empty.action": "Browse the B2B catalogue",
  "dash.buyAgain": "Buy again",
  "dash.buyAgain.basis":
    "Products this company has ordered before · repriced from the current catalogue, never from the old order",
  "dash.buyAgain.lastOrdered": "Last ordered ×{qty}",
  "dash.buyAgain.reorder": "Reorder",
  "dash.buyAgain.unavailable": "Not listed",
  "dash.buyAgain.empty.eyebrow": "Nothing recorded",
  "dash.buyAgain.empty.headline": "No previously ordered product to repeat.",
  "dash.buyAgain.empty.body":
    "Products from this company's past orders appear here so a repeat purchase does not start with a search.",
  "dash.buyAgain.empty.action": "Browse the B2B catalogue",

  "status.order.PENDING_PAYMENT": "Awaiting payment",
  "status.order.PAYMENT_CONFIRMED": "Payment confirmed",
  "status.order.CONFIRMED": "Confirmed",
  "status.order.PROCESSING": "Processing",
  "status.order.SHIPPED": "Shipped",
  "status.order.OUT_FOR_DELIVERY": "Out for delivery",
  "status.order.DELIVERED": "Delivered",
  "status.order.CANCELLED": "Cancelled",
  "status.order.REFUNDED": "Refunded",
  "status.order.RETURN_REQUESTED": "Return requested",
  "status.order.RETURNED": "Returned",

  /* ── Approvals ──────────────────────────────────────────────────────────── */
  "approvals.eyebrow": "Working",
  "approvals.title": "Approvals",
  "approvals.description":
    "Purchase orders held by your company's approval policies until somebody decides.",
  "approvals.basis": "Drawn from the 100 most recent purchase orders raised by this company",
  "approvals.stat.awaiting": "Awaiting approval",
  "approvals.stat.approved": "Approved",
  "approvals.stat.rejected": "Rejected",
  "approvals.stat.policies": "Active policies",
  "approvals.stat.basis":
    "Approved and rejected cover the ten most recent decisions listed below, not this company's whole history",
  "approvals.notApprover":
    "You can read this queue. Approving or rejecting a purchase order requires an approver or admin role at this company.",
  "approvals.pending.title": "Pending approval",
  "approvals.pending.basis":
    "Oldest request first · each total in the currency the purchase order was raised in",
  "approvals.col.po": "Purchase order",
  "approvals.col.waiting": "Waiting",
  "approvals.col.decision": "Decision",
  "approvals.col.outcome": "Outcome",
  "approvals.requestedBy": "requested by {name}",
  "approvals.noNote": "No note",
  "approvals.approverOnly": "Approver only",
  "approvals.pending.empty.eyebrow": "Queue clear",
  "approvals.pending.empty.headline": "No purchase order is waiting for a decision.",
  "approvals.pending.empty.body":
    "A purchase order arrives here the moment its value crosses one of this company's approval thresholds.",
  "approvals.pending.empty.action": "Review approval policies",
  "approvals.decided.title": "Recent decisions",
  "approvals.decided.basis": "The ten most recent decisions, newest first",
  "approvals.allPos": "All purchase orders",
  "approvals.decided.empty.eyebrow": "Nothing recorded",
  "approvals.decided.empty.headline": "No purchase order has been approved or rejected yet.",
  "approvals.decided.empty.body":
    "Every decision taken on this page is written to the purchase order and listed here, most recent first.",
  "approvals.decided.empty.action": "See all purchase orders",
  "approvals.outcome.orderedLabel": "Approved · Ordered",

  /* ── Quotes & RFQs ──────────────────────────────────────────────────────── */
  "quotes.eyebrow": "Working",
  "quotes.title": "Quotes & RFQs",
  "quotes.description": "Requests this company has put to suppliers, and what came back.",
  "quotes.basis": "The 50 most recent requests raised by this company, newest first",
  "quotes.stat.toReview": "Quotes to review",
  "quotes.stat.awaiting": "Awaiting quotes",
  "quotes.stat.accepted": "Accepted",
  "quotes.stat.listed": "Requests listed",
  "quotes.table.basis":
    "Quoted totals in the currency the supplier priced in · no conversion applied",
  "quotes.col.rfq": "RFQ",
  "quotes.col.items": "Items",
  "quotes.col.supplier": "Supplier",
  "quotes.col.quotedTotal": "Quoted total",
  "quotes.col.created": "Created",
  "quotes.needed": "needed {date}",
  "quotes.moreItems": "+{count} more",
  "quotes.noSupplier": "Not yet assigned",
  "quotes.notQuoted": "Not quoted",
  "quotes.empty.eyebrow": "Nothing recorded",
  "quotes.empty.headline": "This company has not put a request to a supplier yet.",
  "quotes.empty.body":
    "A request for quotation asks a supplier to price a specific list of items and quantities. Nothing is committed by sending one, and it can be declined on either side.",
  "quotes.empty.action": "Create your first RFQ",

  /* ── RFQ detail ─────────────────────────────────────────────────────────── */
  "rfq.breadcrumb": "Quotes",
  "rfq.eyebrow": "Request for quotation",
  "rfq.requiredBy": "Raised {date} · required by {required}",
  "rfq.noRequiredBy": "Raised {date} · no required-by date set",
  "rfq.notes": "Request notes",
  "rfq.supplier.quoting": "Quoting supplier",
  "rfq.supplier.none": "No supplier assigned yet",
  "rfq.supplier.noneBody":
    "A request carries at most one supplier, assigned after it is submitted.",
  "rfq.items.title": "Line items",
  "rfq.items.basis":
    "Quantities as requested · unit prices as quoted by the supplier, in {currency}",
  "rfq.col.item": "Item",
  "rfq.col.qty": "Qty",
  "rfq.col.unitQuote": "Unit quote",
  "rfq.col.lineTotal": "Line total",
  "rfq.notPriced": "Not priced",
  "rfq.quotedTotal": "Quoted total",
  "rfq.noQuotedTotal": "The supplier has not priced this request, so there is no quoted total.",
  "rfq.items.empty.eyebrow": "Nothing recorded",
  "rfq.items.empty.headline": "This request has no line items.",
  "rfq.items.empty.body": "A request needs at least one item and quantity for a supplier to price.",
  "rfq.items.empty.action": "Back to quotes",
  "rfq.decision.accept": "Accept quote",
  "rfq.decision.decline": "Decline",
  "rfq.decision.note":
    "Accepting records your acceptance of the supplier's quoted price and closes this request. It does not message the supplier and it does not create an order — confirm with them directly, then raise a purchase order separately.",
  "rfq.decision.noteLink": "raise a purchase order",
  "rfq.decision.repriced":
    "Purchase-order lines are repriced from the catalogue, so the quoted total above is not carried across for you.",
  "rfq.waiting":
    "Waiting on the supplier. No alert is sent when pricing arrives, so this page is where the answer appears.",
  "rfq.messages": "Messages",
  "rfq.messages.window": "Showing the latest {shown} of {total} messages",
  "rfq.sender.you": "You",
  "rfq.sender.supplier": "Supplier",
  "rfq.sender.automated": "{platform} (automated)",
  "rfq.sender.participant": "Participant",
  "rfq.tier.standard": "Standard supplier",
  "rfq.tier.verified": "Verified",
  "rfq.tier.gold": "Gold",
  "rfq.tier.platinum": "Platinum",
  "rfq.deal.eyebrow": "Deal ledger",
  "rfq.deal.description":
    "Compare the latest supplier terms on one commercial basis, then award one exact quote.",
  "rfq.deal.requirements": "Buyer requirements",
  "rfq.deal.requirementsBasis":
    "The requested lines and quantities · supplier offers are kept separately below",
  "rfq.deal.comparisonEyebrow": "Commercial comparison",
  "rfq.deal.comparisonTitle": "Deal Ledger",
  "rfq.deal.comparisonBasis":
    "Latest supplier revisions · all figures in {currency} · no exchange-rate conversion",
  "rfq.deal.empty.eyebrow": "Awaiting offers",
  "rfq.deal.empty.headline": "No invited supplier has submitted a quote yet.",
  "rfq.deal.empty.body":
    "This private request remains visible only to its invited suppliers. Their current offers will appear here without exposing one supplier's terms to another.",
  "rfq.deal.status.SUBMITTED": "Ready to review",
  "rfq.deal.status.ACCEPTED": "Awarded",
  "rfq.deal.status.REJECTED": "Not selected",
  "rfq.deal.status.WITHDRAWN": "Withdrawn",
  "rfq.deal.status.EXPIRED": "Expired",
  "rfq.deal.status.SUPERSEDED": "Superseded",
  "rfq.deal.lowest": "Lowest grand total",
  "rfq.deal.revision": "Revision {revision}",
  "rfq.deal.verified": "{type} reviewed {date}",
  "rfq.deal.net": "Item net",
  "rfq.deal.vat": "Item VAT",
  "rfq.deal.freight": "Freight net",
  "rfq.deal.freightVat": "Freight VAT",
  "rfq.deal.grandTotal": "Grand total",
  "rfq.deal.validUntil": "Valid until",
  "rfq.deal.leadTime": "Lead time",
  "rfq.deal.paymentTerms": "Payment terms",
  "rfq.deal.days": "{count} days",
  "rfq.deal.dueNow": "Due on issue",
  "rfq.deal.netDays": "Net {count} days",
  "rfq.deal.lineDetail": "Quoted lines",
  "rfq.deal.lineBasis":
    "Seller-owned catalogue mappings · prices are VAT-exclusive until the line total",
  "rfq.deal.unitNet": "Unit net",
  "rfq.deal.vatRate": "VAT rate",
  "rfq.deal.expired": "This revision is past its validity time and cannot be awarded.",
  "rfq.deal.readOnly":
    "Only the RFQ requester or a current company administrator may award this quote.",
  "rfq.deal.poLinked": "Draft PO {po}",
  "rfq.deal.legacy.eyebrow": "Legacy quote record",
  "rfq.deal.legacy.body":
    "This earlier single-supplier record remains readable, but it has no immutable commercial fingerprint and cannot be awarded into a draft PO.",
  "rfq.deal.award.open": "Award this quote",
  "rfq.deal.award.title": "Confirm this supplier award",
  "rfq.deal.award.description": "Award {seller}'s exact current revision, valid until {validity}.",
  "rfq.deal.award.effectTitle": "This creates a draft purchase order only.",
  "rfq.deal.award.effectBody":
    "It does not place an order, approve company spend, or take payment. Competing current quotes close when the draft is recorded.",
  "rfq.deal.award.confirm": "Award and create draft PO",
  "rfq.deal.award.doneTitle": "Supplier award recorded.",
  "rfq.deal.award.doneBody": "Draft purchase order {po} now carries the accepted quote exactly.",
  "rfq.deal.award.doneBasis":
    "No order was placed and no payment was taken · the draft remains in the purchase-order register",
  "rfq.deal.award.viewPo": "View draft purchase order",
  "rfq.deal.award.errorTitle": "The quote was not awarded.",
  "rfq.deal.award.error.expired":
    "The quote or its award window has expired. Ask the supplier for a new revision.",
  "rfq.deal.award.error.stale":
    "The commercial terms changed or another quote was already awarded. Review the refreshed Deal Ledger.",
  "rfq.deal.award.error.forbidden": "Your current company role cannot award this RFQ.",
  "rfq.deal.award.error.failed":
    "The award could not be recorded. No draft PO was created; review the ledger and try again.",

  /* ── New RFQ ────────────────────────────────────────────────────────────── */
  "newRfq.breadcrumbOverview": "Overview",
  "newRfq.breadcrumb": "New RFQ",
  "newRfq.eyebrow": "Request for quotation",
  "newRfq.title": "Create a request for quotation",
  "newRfq.description":
    "Describe what you need and in what quantity. A supplier prices it; nothing is committed by sending it.",
  "newRfq.section.request": "The request",
  "newRfq.field.subject": "Subject",
  "newRfq.field.subject.placeholder": "e.g. Safety equipment for a construction site",
  "newRfq.field.category": "Category",
  "newRfq.field.category.select": "Select a category",

  /* The units the RFQ form offers. The VALUE stored in the line note stays the
     English token — it is read by the supplier alongside the rest of the note,
     and a unit that changes with the buyer's interface language is a unit the
     supplier cannot rely on. Only the label a buyer chooses from is localised;
     eight English words in a dropdown on an Arabic page is the same defect as
     an English column heading. */
  "newRfq.unit.pcs": "pcs",
  "newRfq.unit.boxes": "boxes",
  "newRfq.unit.kg": "kg",
  "newRfq.unit.liters": "litres",
  "newRfq.unit.sets": "sets",
  "newRfq.unit.meters": "metres",
  "newRfq.unit.bags": "bags",
  "newRfq.unit.pallets": "pallets",
  "newRfq.field.category.other": "Other",
  "newRfq.field.category.placeholder": "e.g. Safety & PPE",
  "newRfq.field.requiredBy": "Required by",
  "newRfq.field.responseDue": "Supplier responses due",
  "newRfq.field.awardBy": "Award by",
  "newRfq.deadlines.title": "Commercial deadlines",
  "newRfq.deadlines.basis":
    "Response deadline first, award deadline second, required delivery date last",
  "newRfq.suppliers.title": "Invite suppliers",
  "newRfq.suppliers.basis":
    "This is a private RFQ. Only suppliers selected here can see or quote it.",
  "newRfq.suppliers.search": "Search active suppliers",
  "newRfq.suppliers.singleDisclosure":
    "This catalogue request may be sent privately to its current supplier. Add others when you want a competitive comparison.",
  "newRfq.suppliers.minimum": "Select at least two suppliers for a comparable private RFQ.",
  "newRfq.suppliers.selected": "Selected suppliers",
  "newRfq.suppliers.verified": "Verified",
  "newRfq.suppliers.remove": "Remove {supplier}",
  "newRfq.suppliers.searching": "Searching suppliers…",
  "newRfq.suppliers.searchFailed": "Supplier search is temporarily unavailable.",
  "newRfq.suppliers.noResults": "No active suppliers match this search.",
  "newRfq.suppliers.results": "Supplier search results",
  "newRfq.suppliers.ready": "{count} suppliers selected",
  "newRfq.field.city": "Delivery city",
  "newRfq.field.city.hint": "Optional — it lets the supplier quote freight.",
  "newRfq.field.city.placeholder": "City, country",
  "newRfq.priority": "Priority",
  "newRfq.priority.basis":
    "Recorded in the request notes for the supplier to read · nothing routes or times a request by priority",
  "newRfq.priority.normal": "Normal",
  "newRfq.priority.normal.desc": "Routine purchase",
  "newRfq.priority.urgent": "Urgent",
  "newRfq.priority.urgent.desc": "Needed soon — flagged to the supplier",
  "newRfq.priority.critical": "Critical",
  "newRfq.priority.critical.desc": "Blocking — flagged to the supplier",
  "newRfq.items": "Line items",
  "newRfq.items.add": "Add item",
  "newRfq.item": "Item {n}",
  "newRfq.item.remove": "Remove item {n}",
  "newRfq.field.description": "Description",
  "newRfq.field.description.placeholder": "e.g. Safety helmet EN397, hard shell, assorted sizes",
  "newRfq.field.quantity": "Quantity",
  "newRfq.field.unit": "Unit",
  "newRfq.field.target": "Target unit price",
  "newRfq.field.targetIn": "Target unit price ({currency})",
  "newRfq.field.target.hint": "No company currency is set, so a target is recorded per unit only.",
  "newRfq.field.specs": "Specifications",
  "newRfq.field.specs.placeholder": "Brand, certifications, colour…",
  "newRfq.field.notes": "Additional notes",
  "newRfq.field.notes.placeholder":
    "Delivery requirements, packaging, compliance certifications (SASO, Halal), payment preference…",
  "newRfq.basis":
    "Recorded against this company and tracked in the quotes list · no review or response time is guaranteed",
  "newRfq.submit": "Submit RFQ",
  "newRfq.error.noItems": "Add at least one item with a description and a quantity.",
  "newRfq.error.noSupplier": "Select the supplier for this private request.",
  "newRfq.error.twoSuppliers": "Select at least two suppliers for a competitive comparison.",
  "newRfq.error.deadlines": "Set the response, award, and delivery dates in that order.",
  "newRfq.error.failed": "The request could not be submitted. Please try again.",
  "newRfq.done.eyebrow": "Recorded",
  "newRfq.done.title": "Your request for quotation has been recorded.",
  "newRfq.done.basis":
    "No response time is guaranteed and no reminder is sent · it is tracked in the quotes list",
  "newRfq.done.next": "What happens next",
  "newRfq.done.step1": "The request is recorded against this company",
  "newRfq.done.step2": "Only the suppliers you selected receive an invitation",
  "newRfq.done.step3": "Submitted offers appear together in the Deal Ledger",
  "newRfq.done.step4": "Awarding one exact offer creates a draft purchase order",
  "newRfq.done.viewQuotes": "View quotes",
  "newRfq.done.backToOverview": "Back to overview",

  /* ── Purchase orders ────────────────────────────────────────────────────── */
  "po.eyebrow": "Working",
  "po.title": "Purchase Orders",
  "po.description": "Raise, approve and place governed purchase orders for {company}.",
  "po.basis": "Drawn from the 100 most recent purchase orders raised by this company, newest first",
  "po.fromCart.title": "A purchase order is built from real catalogue lines",
  "po.fromCart.body":
    "Add products to the cart, then raise a company purchase order from them. A total entered in a browser is never trusted as the commercial figure.",
  "po.fromCart.action": "Create PO from cart",
  "po.stat.pending": "Pending approval",
  "po.stat.open": "Open POs",
  "po.stat.open.note": "Draft, pending or approved",
  "po.stat.orderedValue": "Ordered value",
  "po.stat.orderedValue.basis":
    "Placed purchase orders within the window above, each in the currency it was raised in · no conversion applied",
  "po.stat.listed": "POs listed",
  "po.table.basis":
    "Each value is the server-priced total held on the purchase order, in the purchase order's own currency",
  "po.col.number": "PO #",
  "po.col.lines": "Lines",
  "po.col.requester": "Requester",
  "po.col.value": "Approved value",
  "po.col.required": "Required",
  "po.lines.legacy": "Legacy header-only PO — recreate before placement",
  "po.lines.count.one": "{count} product line",
  "po.lines.count.other": "{count} product lines",
  "po.noDate": "No date set",
  "po.place": "Place order",
  "po.empty.eyebrow": "Nothing recorded",
  "po.empty.headline": "This company has raised no purchase order.",
  "po.empty.body":
    "A purchase order is built from products already in the cart, so its lines and prices come from the catalogue rather than from a form.",
  "po.empty.action": "Browse the B2B catalogue",
  "po.banner.recorded": "Recorded.",
  "po.banner.failed": "Not recorded.",
  "po.banner.basis": "Written to the purchase order and to this company's approval trail",
  "po.done.approve": "The purchase order is approved.",
  "po.done.reject": "The purchase order is rejected.",
  "po.done.order": "The order is placed.",
  "po.done.cancel": "The purchase order is cancelled.",
  "po.error.identity":
    "That purchase order could not be identified. Reload the page and try again.",
  "po.error.failed": "The request could not be completed. Please try again.",
  "po.status.draft": "Draft",
  "po.status.pending": "Pending approval",
  "po.status.approved": "Approved",
  "po.status.ordered": "Ordered",
  "po.status.rejected": "Rejected",
  "po.status.cancelled": "Cancelled",

  /* ── New purchase order ─────────────────────────────────────────────────── */
  "newPo.breadcrumb": "New",
  "newPo.eyebrow": "Purchase order",
  "newPo.title": "Create a purchase order",
  "newPo.description":
    "Built from the catalogue lines already in your cart. Every price is resolved by the server.",
  "newPo.loading": "Loading this company's purchasing context…",
  "newPo.lines": "Catalogue lines",
  "newPo.lines.basis":
    "Seller, price and eligibility are re-derived from the product record when this is submitted",
  "newPo.lines.count.one": "{count} line",
  "newPo.lines.count.other": "{count} lines",
  "newPo.displayedPrice": "Displayed cart price",
  "newPo.changeSelection": "Change selection",
  "newPo.empty.eyebrow": "Cart empty",
  "newPo.empty.headline": "There is no product in the cart to raise a purchase order from.",
  "newPo.empty.body":
    "A purchase order is built from real catalogue lines, so the cart has to hold at least one B2B-enabled product first.",
  "newPo.empty.action": "Browse the B2B catalogue",
  "newPo.terms.currency": "Company currency",
  "newPo.terms.role": "Role",
  "newPo.terms.spendLimit": "Spend limit",
  "newPo.terms.policyBased": "Policy based",
  "newPo.terms.payment": "Payment terms",
  "newPo.terms.dueOnIssue": "Due on issue",
  "newPo.terms.net": "NET {days}",
  "newPo.field.requiredBy": "Required by",
  "newPo.field.notes": "Buyer notes",
  "newPo.field.notes.placeholder":
    "Delivery instructions, project reference, internal cost centre…",
  "newPo.estimate": "Cart estimate",
  "newPo.mixedCurrency":
    "Some cart display prices are in another currency. No conversion is guessed; the server resolves the company-currency B2B price.",
  "newPo.basis":
    "The authoritative total is calculated from current B2B price tiers and VAT · no amount from this browser is accepted as the commercial total",
  "newPo.notAllB2B":
    "Remove consumer or unknown-channel lines before raising a governed purchase order.",
  "newPo.submit": "Create purchase order",
  "newPo.submitting": "Creating…",
  "newPo.done.eyebrow": "Created",
  "newPo.done.basis":
    "Product lines, price tiers and VAT rules were snapshotted for approval · stock and commercial terms are checked again before placement",
  "newPo.done.total": "Server-priced total",
  "newPo.done.back": "Return to purchase orders",
  "newPo.unavailable": "This company account is unavailable.",

  /* ── Billing ────────────────────────────────────────────────────────────── */
  "billing.eyebrow": "Money",
  "billing.title": "Billing & Invoices",
  "billing.description": "Credit terms, exposure and tax invoices for {company}.",
  "billing.credit.eyebrow": "Credit line · NET {terms}",
  "billing.credit.none":
    "No credit limit is recorded for {company}. There is no self-service credit application; an account manager sets one.",
  "billing.credit.limit": "Limit",
  "billing.credit.outstanding": "Outstanding in {currency}",
  "billing.credit.available": "Available",
  "billing.credit.meter": "{pct}% of the {currency} credit limit drawn",
  "billing.credit.drawn": "{pct}% of the credit line drawn",
  "billing.credit.basis":
    "The credit limit is recorded without a currency and is read here as {currency}, this company's jurisdiction currency. Only {currency} invoices are drawn against it.",
  "billing.credit.uncovered":
    "Not counted above: {amounts} outstanding in other currencies. These cannot be measured against a {currency} limit — the platform holds no exchange rates — so they are stated separately rather than converted.",
  "billing.outstanding": "Outstanding balance",
  "billing.outstanding.clear": "Nothing outstanding.",
  "billing.outstanding.basis": "Unpaid tax invoices, one line per currency · no conversion applied",
  "billing.outstanding.settle":
    "Outstanding invoices are settled by bank transfer against the invoice number. Online payment is not connected.",
  "billing.aging.title": "Aging by currency",
  "billing.aging.basis":
    "Unpaid invoice totals bucketed by days past their NET date · currencies are never added together",
  "billing.bucket.current": "Current",
  "billing.bucket.1to30": "1–30 days",
  "billing.bucket.31to60": "31–60 days",
  "billing.bucket.60plus": "60+ days",
  "billing.aging.empty.eyebrow": "Nothing outstanding",
  "billing.aging.empty.headline": "Every tax invoice issued to this company is settled.",
  "billing.aging.empty.body":
    "An unpaid invoice is bucketed here by how far past its NET date it has run.",
  "billing.invoices.title": "Tax invoices",
  "billing.invoices.basis":
    "Every invoice issued against this company's orders, newest first · the amount column excludes VAT, which is its own column",
  "billing.col.invoice": "Invoice #",
  "billing.col.po": "PO",
  "billing.col.issued": "Issued",
  "billing.col.due": "Due",
  "billing.col.amount": "Amount",
  "billing.col.vat": "VAT",
  "billing.col.file": "File",
  "billing.noPo": "No PO",
  "billing.noFile": "No file",
  "billing.downloadPdf": "Download invoice {number} as PDF",
  "billing.status.paid": "Paid",
  "billing.status.due": "Due",
  "billing.status.overdue": "Overdue",
  "billing.invoices.empty.eyebrow": "Nothing recorded",
  "billing.invoices.empty.headline": "No tax invoice has been issued to this company.",
  "billing.invoices.empty.body":
    "Tax invoices are not generated automatically. Request one from your account contact and it is listed here once it is issued.",
  "billing.invoices.empty.action": "See purchase orders",

  /* ── Spend analytics ────────────────────────────────────────────────────── */
  "analytics.eyebrow": "Money",
  "analytics.title": "Spend Analytics",
  "analytics.description": "Approved and ordered purchasing across {company}, in {currency}.",
  "analytics.basis": "Approved and ordered purchase orders, in {currency} · {excluded}",
  "analytics.excluded.none": "every purchase order this company has raised is in this currency",
  "analytics.excluded.one": "1 purchase order raised in another currency is not counted",
  "analytics.excluded.other": "{count} purchase orders raised in other currencies are not counted",
  "analytics.committed": "Committed spend",
  "analytics.committed.basis": "Approved and ordered purchase orders",
  "analytics.thisMonth": "This month",
  "analytics.thisMonth.basis": "Calendar month to date",
  "analytics.awaiting": "Awaiting approval",
  "analytics.awaiting.basis": "Not yet committed",
  "analytics.byDept": "Spend by department",
  "analytics.byDept.basis": "Department is taken from each requester's company membership",
  "analytics.monthly": "Monthly spend",
  "analytics.monthly.basis":
    "The last six calendar months, by the date each purchase order was raised",
  "analytics.meterLabel": "{name} committed spend",
  "analytics.empty.eyebrow": "Nothing committed",
  "analytics.empty.headline": "No purchase order has been approved or placed yet.",
  "analytics.empty.body":
    "Spend is measured from approved and ordered purchase orders only, so this page fills in as the first approvals go through.",
  "analytics.empty.action": "See the approval queue",
  "analytics.month.jan": "Jan",
  "analytics.month.feb": "Feb",
  "analytics.month.mar": "Mar",
  "analytics.month.apr": "Apr",
  "analytics.month.may": "May",
  "analytics.month.jun": "Jun",
  "analytics.month.jul": "Jul",
  "analytics.month.aug": "Aug",
  "analytics.month.sep": "Sep",
  "analytics.month.oct": "Oct",
  "analytics.month.nov": "Nov",
  "analytics.month.dec": "Dec",

  /* ── Team ───────────────────────────────────────────────────────────────── */
  "team.eyebrow": "Administration",
  "team.title": "Team & Roles",
  "team.description": "Who may buy on behalf of {company}, and up to what value.",
  /* Each role's two sentences are read off the server's own gates — the team,
     policy and delivery-site actions, and the purchase-order route. They are
     cited in app/b2b/team/page.tsx. An administrator was choosing between three
     words and a colour; these say what the choice grants and what it withholds,
     so do not "tighten" a limit out of them. */
  "team.roles": "What each role may do",
  "team.role.admin": "Admin",
  "team.role.admin.desc":
    "Invites colleagues and sets every role and spend limit, writes the approval policies, adds delivery sites, and may approve any purchase order whichever policy governs it.",
  "team.role.admin.cannot":
    "Cannot approve their own purchase order while any other approver is on the team.",
  "team.role.approver": "Approver",
  "team.role.approver.desc":
    "Approves and rejects the purchase orders the governing policy names their role for, and any order no policy covers. Places or cancels an order without being held to a spend limit.",
  "team.role.approver.cannot":
    "Cannot invite a colleague, change a role or a spend limit, write a policy, or add a delivery site.",
  "team.role.buyer": "Buyer",
  "team.role.buyer.desc":
    "Raises requests for quotation and purchase orders, and places or cancels their own up to the spend limit recorded against them.",
  "team.role.buyer.cannot":
    "Cannot approve or reject anything, their own request included, and cannot place an order above their spend limit.",
  "team.roles.basis":
    "Read from the gates the server enforces: the team, policy and delivery-site actions admit an administrator only, and the purchase-order route decides an approval by the role the governing policy names",
  "team.readOnly":
    "You can read this page but not change it. Only a company administrator can invite a colleague, change a role or a spend limit, or revoke access.",
  "team.invite": "Invite a member",
  "team.invite.name": "Full name",
  "team.invite.email": "Work email",
  "team.invite.role": "Role",
  "team.invite.spendLimit": "Spend limit ({currency})",
  "team.invite.spendLimit.hint": "Leave blank for no limit.",
  "team.invite.basis":
    "Department is optional · an invited member joins with a pending status until they set a password",
  "team.invite.submit": "Send invite",
  "team.members": "Members",
  "team.members.basis":
    "Spend limits are recorded without a currency and read as {currency}, this company's jurisdiction currency",
  "team.members.pending.one": "1 invitation is outstanding",
  "team.members.pending.other": "{count} invitations are outstanding",
  "team.col.member": "Member",
  "team.col.role": "Role",
  "team.col.since": "On record since",
  "team.col.spendLimit": "Spend limit",
  "team.col.access": "Access",
  "team.status.invited": "Invited",
  /* An invitation and a colleague at their desk used to look identical in this
     column. The hint is the fact that separates them, and it is the User row's
     own: a PENDING account has no password and cannot sign in. */
  "team.status.invited.hint": "Has not set a password yet",
  "team.status.active": "Active",
  "team.status.suspended": "Suspended",
  /* Revoked is this COMPANY's decision (CompanyMember.isActive); suspended is
     the PLATFORM's (User.status). Reporting both as "Suspended" told an
     administrator their own action had been taken by someone else. */
  "team.status.revoked": "Access revoked",
  "team.suspend": "Suspend",
  "team.revoke": "Revoke",
  "team.reactivate": "Reactivate",
  "team.resend": "Resend invitation",
  "team.resend.sent": "The invitation has been sent again.",
  "team.resend.notSent":
    "The invitation could not be sent, because email delivery is not configured on this deployment. Nothing about the member has changed.",
  "team.resend.notOpen":
    "There is no open invitation for that colleague any more, so nothing was sent. They may have accepted it already, or the company account may no longer be active.",
  "team.resend.accepted":
    "That colleague has already set a password, so there is nothing to resend.",
  "team.resend.notPending":
    "That membership is not live, so no invitation was sent. Reactivate it first.",
  "team.resend.notFound": "That membership is no longer on this company's record.",
  "team.empty.eyebrow": "Nothing recorded",
  "team.empty.headline": "This company has no member other than its administrator.",
  "team.empty.body":
    "Invite a colleague above; they join with a pending status until they set a password, and they can buy only within the spend limit recorded against them.",
  "team.empty.action": "Read the approval policies",

  /* ── Company ────────────────────────────────────────────────────────────── */
  "company.eyebrow": "Administration",
  "company.basis": "{city}, {country} · company account opened {opened}",
  "company.status.active": "Verified & active",
  "company.status.pending": "Pending verification",
  "company.status.suspended": "Suspended",
  "company.registration": "Registration",
  "company.cr": "CR number",
  "company.vat": "VAT number",
  "company.industry": "Industry",
  "company.size": "Company size",
  "company.paymentTerms": "Payment terms",
  "company.paymentTerms.unit": "days net",
  "company.paymentTerms.prepaid": "Prepaid",
  "company.lifetimeSpend": "Lifetime spend",
  "company.lifetimeSpend.basis":
    "Paid orders only, each in its own currency · no conversion applied",
  "company.counts": "Orders · POs · RFQs",
  "company.counts.basis": "Every record this company holds, not a window",
  "company.team": "Team",
  "company.team.manage": "Manage team",
  "company.team.unknown": "Unknown member",
  "company.team.noEmail": "No email recorded",
  "company.sites": "Delivery sites",
  "company.sites.manage": "Manage sites",
  "company.sites.empty.eyebrow": "Nothing recorded",
  "company.sites.empty.headline": "No delivery site has been recorded for this company.",
  "company.sites.empty.body":
    "An order ships to a recorded site, so at least one is needed before an order can be placed.",
  "company.sites.empty.action": "Add a delivery site",

  /* ── Delivery sites ─────────────────────────────────────────────────────── */
  "sites.eyebrow": "Administration",
  "sites.title": "Delivery Sites",
  "sites.description": "The locations an order raised by this company can be shipped to.",
  "sites.add": "Add a site",
  "sites.field.label": "Site name",
  "sites.field.label.placeholder": "e.g. Main warehouse",
  "sites.field.line1": "Address line 1",
  "sites.field.line2": "Address line 2",
  "sites.field.optional": "Optional.",
  "sites.field.city": "City",
  "sites.field.country": "Country",
  "sites.field.postal": "Postal code",
  "sites.submit": "Add site",
  "sites.default": "Default",
  "sites.setDefault": "Set as default",
  "sites.deleteConfirm":
    "Remove the delivery site “{name}”? This cannot be undone.",
  "sites.empty.eyebrow": "Nothing recorded",
  "sites.empty.headline": "No delivery site has been recorded for this company.",
  "sites.empty.body":
    "An order ships to a recorded site, so at least one is needed before an order can be placed. A site can be added by a company administrator.",
  "sites.empty.action": "Open the company profile",
  "sites.country.AE": "United Arab Emirates",
  "sites.country.SA": "Saudi Arabia",
  "sites.country.QA": "Qatar",
  "sites.country.KW": "Kuwait",
  "sites.country.OM": "Oman",
  "sites.country.BH": "Bahrain",

  /* ── Approval policies ──────────────────────────────────────────────────── */
  "policies.eyebrow": "Administration",
  "policies.title": "Approval Policies",
  "policies.description": "Hold a purchase order for sign-off once its value crosses a threshold.",
  "policies.new": "New policy",
  "policies.field.name": "Policy name",
  "policies.field.name.placeholder": "e.g. High-value orders",
  "policies.field.threshold": "Threshold ({currency})",
  "policies.field.approver": "Who signs off",
  "policies.approver.approver": "Approver signs off",
  "policies.approver.admin": "Admin signs off",
  "policies.submit": "Add policy",
  "policies.requiredAbove": "{role} approval required above",
  "policies.active": "Active",
  "policies.off": "Off",
  "policies.enable": "Enable",
  "policies.disable": "Disable",
  "policies.basis":
    "Each threshold is recorded in the currency its policy stores · a purchase order is routed by the policy whose threshold it crosses",
  "policies.empty.eyebrow": "Nothing recorded",
  "policies.empty.headline": "No approval policy is configured for this company.",
  "policies.empty.body":
    "Until a threshold exists, every purchase order this company raises can be placed without a second pair of eyes.",
  "policies.empty.action": "Read who can approve",
  "policies.role.admin": "Admin",
  "policies.role.approver": "Approver",

  /* ── Requisition lists ──────────────────────────────────────────────────── */
  "lists.eyebrow": "Working",
  "lists.title": "Requisition Lists",
  "lists.description":
    "Baskets this company buys on a cycle, repriced from the catalogue every time.",
  "lists.new": "New list",

  /* The provenance the outcome banner carries on THIS page. A requisition line
     is not written to a purchase order and not written to an approval trail, so
     it must not borrow the purchase-order banner's sentence — a banner that
     cites the wrong register is a claim the database does not hold. */
  "lists.banner.basis":
    "Written to this requisition list · repriced from the catalogue when the list is reordered",
  "lists.field.name": "List name",
  "lists.field.name.placeholder": "e.g. Monthly PPE restock",
  "lists.create": "Create list",
  "lists.items.one": "{count} item",
  "lists.items.other": "{count} items",
  "lists.delete": "Delete the list {name}",
  "lists.deleteConfirm": "Delete the requisition list “{name}” and all its items? This cannot be undone.",
  "lists.emptyList": "This list holds nothing yet — add a product by its SKU below.",
  "lists.removeItem": "Remove {item} from {list}",
  "lists.removeItemConfirm": "Remove “{item}” from “{list}”? This cannot be undone.",
  "lists.addBySku": "Add by SKU",
  "lists.quantity": "Quantity",
  "lists.addToList": "Add this SKU to {name}",
  "lists.basis": "Repriced from the current catalogue when reordered",
  "lists.reorder": "Reorder",
  "lists.reorder.enabled": "Add every catalogue item on this list to the cart",
  "lists.reorder.disabled":
    "Nothing to reorder — no item on this list is linked to a catalogue product",
  "lists.reorder.failed": "This list could not be repriced.",
  "lists.reorder.incomplete":
    "The pricing response was incomplete, so nothing was added to the cart.",
  "lists.empty.eyebrow": "Nothing recorded",
  "lists.empty.headline": "No requisition list has been saved yet.",
  "lists.empty.body":
    "A list holds the SKUs and quantities this company buys on a cycle. Reordering one reprices every line from the current catalogue rather than repeating an old price.",
  "lists.empty.action": "Browse the B2B catalogue",

  /* ── RFQ status labels ──────────────────────────────────────────────────── */
  "status.rfq.DRAFT": "Draft",
  "status.rfq.SUBMITTED": "Submitted",
  "status.rfq.UNDER_REVIEW": "Under review",
  "status.rfq.QUOTED": "Quote received",
  "status.rfq.NEGOTIATING": "Negotiating",
  "status.rfq.ACCEPTED": "Accepted",
  "status.rfq.REJECTED": "Rejected",
  "status.rfq.EXPIRED": "Expired",
  "status.rfq.CANCELLED": "Cancelled",

  /* ── Server-action outcomes ─────────────────────────────────────────────
     Shown by <ValidatedForm> and by the requisition-list banner. A Server
     Action runs before the page and has no locale of its own, so these are
     resolved inside the action from the same cookie next-intl reads. See
     ./action-i18n.ts. */
  "act.list.noCompany": "Sign in with a company account to create requisition lists.",
  "act.list.needName": "Give the list a name.",
  "act.list.created": "The list “{name}” has been created.",
  "act.list.skuUnavailable":
    "{sku} is no longer available for B2B ordering, so it was not added to the list.",
  "act.list.itemAdded": "{name} has been added to the list.",
  "act.list.itemFreeText": "{sku} is not in the catalogue, so it was added as a free-text line.",
  "act.companyComplete.signIn": "Sign in again to complete the company profile.",
  "act.companyComplete.value": "Check this value.",
  "act.companyComplete.fields": "Check the highlighted fields.",
  "act.companyComplete.ownerOnly": "Only the active company owner can complete this profile.",
  "act.companyComplete.wrongState":
    "This company is no longer waiting for profile completion. Refresh to see its current status.",
  "act.companyComplete.duplicate":
    "That registration or VAT number is already used by another company in this country.",
  "act.companyComplete.failed": "The profile could not be submitted. Your company remains unchanged.",
  "act.team.adminOnly": "Only a company administrator can invite a member.",
  "act.team.needNameEmail": "A name and a work email are both required.",
  "act.team.emailInvalid": "Enter a valid email address.",
  "act.team.roleInvalid": "Choose one of the three company roles.",
  "act.team.spendPositive": "A spend limit must be a positive number, or blank for no limit.",
  "act.team.emailTaken": "That email address is already registered.",
  "act.team.alreadyInvited":
    "That colleague has already been invited and has not set a password yet. Use Resend invitation on their row instead.",
  "act.team.failed": "The member could not be invited. Please try again.",
  "act.team.inviteSent": "An invitation email has been sent to {email}.",
  "act.team.inviteNotSent":
    "{email} has been added and shows as invited until they set a password. No invitation email was sent, because email delivery is not configured on this deployment.",
  "act.sites.adminOnly": "Only a company administrator can manage delivery sites.",
  "act.sites.required": "A site name, an address line and a city are all required.",
  "act.sites.added": "“{label}” has been added as a delivery site.",
  "act.policies.adminOnly": "Only a company administrator can manage approval policies.",
  "act.policies.needName": "Give the policy a name.",
  "act.policies.needThreshold": "Enter a threshold amount above zero.",
  "act.policies.added": "The policy “{name}” has been added.",
  "act.rfq.invalid": "The request could not be read. Check the items and quantities and try again.",
  "act.rfq.dateInvalid": "Enter a valid required-by date.",
  "act.rfq.failed": "The request could not be created.",

  /* ── Business registration ──────────────────────────────────────────────── */
  "register.eyebrow": "B2B marketplace",
  "register.title": "Put your company’s purchasing in one place.",
  "register.titleAlt": "اشترِ لحساب شركتك عبر {platform}.",
  "register.lead":
    "Register your company to request supplier quotes, issue purchase orders, manage buyers and keep every approval attached to one account.",
  "register.process.title": "From registration to a working buyer account",
  "register.process.company": "Register the company",
  "register.process.company.desc": "Add its legal details and commercial registration number.",
  "register.process.review": "Avenick reviews the record",
  "register.process.review.desc": "The company remains pending while its registration is checked.",
  "register.process.open": "The buyer workspace opens",
  "register.process.open.desc":
    "Approved accounts can use B2B pricing, purchase orders, approval policies and team access.",
  "register.process.basis":
    "No review time is promised. Sign in at any time to see the current status.",
  "register.requirements.title": "Have these ready",
  "register.requirements.cr": "Commercial registration",
  "register.requirements.cr.desc":
    "The registration number exactly as it appears on the company record.",
  "register.requirements.admin": "Administrator details",
  "register.requirements.admin.desc":
    "The work email and contact details of the first company administrator.",
  "register.requirements.location": "Registered location",
  "register.requirements.location.desc": "The country and city in which the company is registered.",
  "register.plate.eyebrow": "The register",
  "register.plate.line":
    "One company account. One approval trail. Every figure in the currency it was recorded in.",
  "register.feature.pricing": "B2B pricing",
  "register.feature.pricing.desc": "Quantity-based prices, wherever a supplier publishes them.",
  "register.feature.po": "Purchase orders",
  "register.feature.po.desc": "Raise, route and place purchase orders with an approval trail.",
  "register.feature.team": "Team management",
  "register.feature.team.desc": "Add buyers with role-based spend limits.",
  "register.feature.terms": "Payment terms",
  "register.feature.terms.desc": "The terms approved for your company are applied at checkout.",
  "register.signedIn.title": "Your personal account stays separate",
  "register.signedIn.body":
    "Create or join a business workspace with this sign-in. Personal orders and business purchasing remain in their own sections.",
  "register.existing.title": "Creating a separate business workspace",
  "register.existing.body":
    "{email} remains your personal sign-in and becomes the first administrator of this workspace. No second email or password is needed.",
  "register.existing.join": "Join an existing company instead",
  "register.existing.form.title": "Add your company workspace",
  "register.existing.form.body":
    "Enter company details only. Your current identity is used as the workspace owner without changing the personal account.",
  "register.existing.submit": "Create business workspace",
  "register.existing.error.session": "Your session could not be verified. Sign in again and retry.",
  "register.existing.error.inactive":
    "This personal account is not active, so a business workspace cannot be added.",
  "register.existing.error.joinPending":
    "This account already has a company join request. Open the join page to review its status.",
  "register.existing.error.validation": "Check the highlighted company details and try again.",
  "register.existing.error.companyExists":
    "That company is already registered. Use Join an existing company instead.",
  "register.existing.error.eligibility":
    "This account is already connected to a business workspace or join request.",
  "register.existing.error.duplicate": "Those company details are already registered.",
  "register.signOut": "Sign out",
  "register.form.title": "Create a business account",
  "register.form.body":
    "Add the company record first, then create the administrator login. Fields marked optional can be completed later.",
  "register.section.company": "Company",
  "register.section.admin": "Company administrator",
  "register.field.nameEn": "Company name (English)",
  "register.field.nameAr": "Company name (Arabic) — optional",
  "register.field.nameAr.placeholder": "اسم الشركة بالعربية",
  "register.field.cr": "Commercial registration number",
  "register.field.vat": "VAT number — optional",
  "register.field.vat.hint": "Add it now to have tax invoices issued against it.",
  "register.field.industry": "Industry",
  "register.field.industry.select": "Select an industry",
  "register.field.size": "Company size",
  "register.field.size.select": "Select a company size",
  "register.field.country": "Country",
  "register.field.country.select": "Select a country",
  "register.field.city": "City",
  "register.field.firstName": "First name",
  "register.field.lastName": "Last name",
  "register.field.email": "Work email",
  "register.field.phone": "Phone — optional",
  "register.field.phone.hint": "International format, e.g. +9715xxxxxxx.",
  "register.field.password": "Password",
  "register.field.password.hint":
    "At least 8 characters, with one uppercase letter and one number.",
  "register.field.language": "Preferred language",
  "register.submit": "Create business account",
  "register.submit.basis":
    "Every account is reviewed before B2B pricing and credit terms are enabled",
  "register.haveAccount": "Already have an account?",
  "register.signIn": "Sign in",
  // A second link to the same place, next to the form. It needs its own name:
  // two links with an identical accessible name and href read to a screen
  // reader as one control repeated, with nothing to choose between them.
  "register.signInInstead": "Sign in instead",
  "register.pending.title": "{company} is awaiting verification",
  "register.pending.body":
    "The company account was created on {date} and is in review. {platform} checks the commercial registration before B2B pricing, purchase orders, credit terms and team accounts are switched on, so the buyer workspace stays closed until then.",
  "register.pending.body2":
    "There is nothing further to submit and no need to register again — this page opens the workspace as soon as the company is approved.",
  "register.suspended.title": "{company} is not active",
  "register.suspended.closed":
    "This company account is closed, so the buyer workspace is unavailable. Personal shopping is unaffected.",
  "register.suspended.body":
    "This company account is suspended, so the buyer workspace is unavailable. Personal shopping is unaffected.",
  "register.inactive.title": "Your access to {company} is inactive",
  "register.inactive.body":
    "The company is active but your membership is not. A company administrator can re-enable it, or restore your buyer role if it was changed.",
  "register.support": "Ask support about this account",
  "register.submitted.title": "Registration submitted",
  "register.submitted.body":
    "The company and its administrator account have been created. A new company account is reviewed before B2B pricing, purchase orders and credit terms are enabled.",
  "register.submitted.body2": "Sign in to read the current verification status of the company.",
  "register.error.origin":
    "Registration is temporarily unavailable: the application origin could not be resolved.",
  "register.error.unreachable":
    "The registration service could not be reached. Please try again in a moment.",
  "register.error.http": "Registration failed (HTTP {status}). Please try again.",
  "register.created": "Business account created (company status: {status}). Sign in to continue.",
  "register.industry.INDUSTRIAL_SUPPLIES": "Industrial supplies",
  "register.industry.ELECTRONICS": "Electronics",
  "register.industry.OFFICE_SUPPLIES": "Office supplies",
  "register.industry.SAFETY_PPE": "Safety & PPE",
  "register.industry.FOOD_HOSPITALITY": "Food & hospitality",
  "register.industry.BUILDING_MATERIALS": "Building materials",
  "register.industry.HEALTHCARE": "Healthcare",
  "register.industry.RETAIL": "Retail",
  "register.industry.MANUFACTURING": "Manufacturing",
  "register.industry.TECHNOLOGY": "Technology",
  "register.industry.OTHER": "Other",
  "register.size.MICRO": "Micro — 1–9 employees",
  "register.size.SMALL": "Small — 10–49 employees",
  "register.size.MEDIUM": "Medium — 50–249 employees",
  "register.size.LARGE": "Large — 250–999 employees",
  "register.size.ENTERPRISE": "Enterprise — 1,000+ employees",
  "register.language.AR": "العربية — Arabic",
  "register.language.EN": "English",
  "register.created.unreported": "unreported",

  /* ── The application status screen ───────────────────────────────────────
     Shown to a member whose company is still PENDING_VERIFICATION — the page
     /b2b bounces them to on every visit until a reviewer acts. Every sentence
     here has to survive being read for the fifth time by someone who can do
     nothing to speed it up, which is why none of them promises a review time:
     nothing in this system measures one. */
  "status.eyebrow": "Application status",
  "status.pill.review": "In review",
  "status.lead":
    "This company account has been created and is with {platform} for verification. The buyer workspace opens on approval — nothing is waiting on you.",
  "status.filed.submitted": "Application received",
  "status.filed.cr": "Commercial registration",
  "status.filed.country": "Registered in",
  "status.filed.basis":
    "The values filed with this application. Quote the registration number if you contact support about this account.",
  "status.stages": "Where the application stands",
  "status.current": "Current",
  "status.step.received": "Application received",
  "status.step.received.desc":
    "The company account and its administrator login were created. You can sign in today — only the buyer workspace is closed.",
  "status.step.review": "Verification in review",
  "status.step.review.desc":
    "{platform} checks the commercial registration against the market that issued it. There is nothing further to submit.",
  "status.step.open": "Buyer workspace opens",
  "status.step.open.desc":
    "B2B pricing, purchase orders, approval policies, spend limits and team accounts switch on. Sign in as usual and this page becomes the workspace.",
  "status.next": "What happens next",
  "status.next.nothingToDo":
    "Nothing is waiting on you. No document, no payment and no second registration: a second application would be refused, because this registration number is already filed.",
  "status.next.noEta":
    "No review time is promised. A company is approved once its registration has been checked, not on a schedule.",
  "status.next.returning":
    "You can close this page. Signing in again brings you back here until the company is approved, and straight into the workspace afterwards.",
  /* ── /b2b/join: applying to a company that already exists ─────────────── */
  "meta.join": "Join your company",
  "join.eyebrow": "Additional user",
  "join.title": "Join a company already on the platform",
  "join.lead":
    "Your company is registered on {platform}. Apply with your work email address and the administrator who registered it decides whether to admit you.",
  "join.gates.title": "What has to be true",
  "join.gates.cr": "The commercial registration number matches a company already registered here.",
  "join.gates.domain": "Your email address is at a domain that company is recognised at.",
  "join.gates.email": "You confirm that address by following a link we send to it.",
  "join.gates.admin":
    "An administrator at the company approves you. Nothing is visible to you before that.",
  "join.cr": "Commercial registration number",
  "join.cr.hint": "The company's CR, as printed on its registration certificate.",
  "join.firstName": "First name",
  "join.lastName": "Last name",
  "join.email": "Work email address",
  "join.email.hint": "Must be at the company's own domain. A personal address will be refused.",
  "join.phone": "Mobile number",
  "join.phone.hint": "Optional. International format, e.g. +9715xxxxxxx.",
  "join.department": "Department",
  "join.role": "What you do",
  "join.role.hint": "A hint for the administrator. They set the role you are actually given.",
  "join.language": "Preferred language",
  "join.password": "Password",
  "join.password.hint": "At least 8 characters, with an uppercase letter and a number.",
  "join.basis":
    "No access is granted by this form. The account stays inactive until an administrator at the company approves it.",
  "join.submit": "Apply to join",
  "join.submitted.body":
    "If that company can accept an application from this address, a confirmation email is on its way.",
  "join.instead": "Your company is not registered yet?",
  "join.instead.link": "Register the company instead",
  "join.error.origin":
    "This deployment cannot resolve its own address, so the application could not be submitted.",
  "join.error.unreachable": "The application could not be submitted. Please try again.",
  "join.error.http": "The application was refused (HTTP {status}).",
  "register.joinInstead": "Already registered by a colleague?",
  "register.joinInstead.link": "Join the existing company account",
  "join.country": "Country of registration",
  "join.country.hint":
    "Which national registry issued that CR. A registration number only identifies a company within its own market.",
  /* ── The approvals queue on /b2b/team ─────────────────────────────────── */
  "act.join.adminOnly": "Only a company administrator can decide who joins.",
  "act.join.roleInvalid": "Choose one of the three company roles.",
  "act.join.notFound": "That request is no longer available.",
  "act.join.notConfirmed":
    "This person has not confirmed their email address yet, so they cannot be admitted.",
  "act.join.alreadyDecided": "That request has already been decided.",
  "act.join.failed": "The request could not be completed. Please try again.",
  "act.join.approved": "Approved. They can now sign in and buy on behalf of the company.",
  "act.join.approvedNotNotified":
    "Approved. They can now sign in \u2014 but no email could be sent, so tell {email} directly, or they have no way to know.",
  "act.join.rejected":
    "Rejected. They have not been given any access, and can only be added by invitation from now on.",
  "team.join.title": "Requests to join",
  "team.join.basis":
    "People who found this company by its commercial registration number. Nobody here has any access until you approve them.",
  "team.join.askedFor": "Asked to join as {role}",
  "team.join.awaitingYou": "Waiting on you",
  "team.join.awaitingEmail": "Waiting on them",
  "team.join.awaitingEmail.detail":
    "They have not confirmed their email address yet. Nothing is asked of you until they do.",
  "team.join.role": "Admit as",
  "team.join.approve": "Approve",
  "team.join.reject": "Reject",
  "team.join.reason": "Reason (optional)",
  "team.join.reason.hint": "Recorded against the decision. Not sent to the applicant.",
} as const;

export type B2BKey = keyof typeof en;

const ar: Record<B2BKey, string> = {
  /* ── The shell ──────────────────────────────────────────────────────────── */
  "shell.workspace": "مساحة عمل المشتري",
  "shell.forBusiness": "{platform} للأعمال",
  "shell.newRfq": "طلب عرض سعر",
  "shell.newRfqFull": "إنشاء طلب عرض سعر",
  "shell.nav": "بوابة الأعمال",

  "meta.register": "سجّل شركتك",
  "meta.company": "ملف الشركة",
  "meta.companyComplete": "استكمال ملف الشركة",

  /* ── Company profile completion ───────────────────────────────────────── */
  "companyComplete.eyebrow": "تهيئة حساب الشركة",
  "companyComplete.title": "استكمال بيانات {company}",
  "companyComplete.status": "بيانات مطلوبة",
  "companyComplete.description":
    "راجِع البيانات النظامية للشركة. عند الإرسال ينتقل الملف إلى مدير المنصة للتحقق، ولا يُفعَّل الشراء بعد.",
  "companyComplete.back": "العودة إلى حالة الحساب",
  "companyComplete.field.nameEn": "الاسم النظامي للشركة بالإنجليزية",
  "companyComplete.field.nameAr": "الاسم النظامي للشركة بالعربية — اختياري",
  "companyComplete.field.cr": "رقم السجل التجاري",
  "companyComplete.field.vat": "الرقم الضريبي — اختياري",
  "companyComplete.field.industry": "النشاط",
  "companyComplete.field.size": "حجم الشركة",
  "companyComplete.field.country": "الدولة",
  "companyComplete.field.city": "المدينة",
  "companyComplete.submit": "إرسال للتحقق",
  "companyComplete.submitting": "جارٍ الإرسال…",
  "companyComplete.error.network": "تعذّر اتصال البوابة بالخادم. حاول مرة أخرى.",
  "companyComplete.industry.industrial": "المستلزمات الصناعية",
  "companyComplete.industry.electronics": "الإلكترونيات",
  "companyComplete.industry.office": "المستلزمات المكتبية",
  "companyComplete.industry.safety": "السلامة ومعدات الوقاية",
  "companyComplete.industry.food": "الأغذية والضيافة",
  "companyComplete.industry.building": "مواد البناء",
  "companyComplete.industry.healthcare": "الرعاية الصحية",
  "companyComplete.industry.retail": "التجزئة",
  "companyComplete.industry.manufacturing": "التصنيع",
  "companyComplete.industry.technology": "التقنية",
  "companyComplete.industry.other": "أخرى",
  "companyComplete.size.micro": "متناهية الصغر (1–9)",
  "companyComplete.size.small": "صغيرة (10–49)",
  "companyComplete.size.medium": "متوسطة (50–249)",
  "companyComplete.size.large": "كبيرة (250–999)",
  "companyComplete.size.enterprise": "مؤسسة (1,000 فأكثر)",

  "nav.group.working": "قيد العمل",
  "nav.group.money": "المالية",
  "nav.group.administration": "الإدارة",
  "nav.overview": "نظرة عامة",
  "nav.approvals": "الاعتمادات",
  "nav.quotes": "عروض الأسعار",
  "nav.purchaseOrders": "أوامر الشراء",
  "nav.orders": "طلبات الشركة",
  "nav.returns": "المرتجعات",
  "nav.lists": "قوائم الطلب المتكرر",
  "nav.billing": "الفوترة والفواتير",
  "nav.analytics": "تحليلات الإنفاق",
  "nav.policies": "سياسات الاعتماد",
  "nav.team": "الفريق والصلاحيات",
  "nav.addresses": "مواقع التسليم",
  "nav.company": "الشركة",
  "nav.viewOnly": "اطّلاع فقط",

  /* ── Shared vocabulary ──────────────────────────────────────────────────── */
  "common.notRecorded": "غير مسجَّل",
  "common.notSet": "غير محدَّد",
  "common.unknown": "غير معروف",
  "common.unlimited": "بلا حد",
  "common.unassigned": "غير مُسنَد",
  "common.none": "—",
  "common.you": "(أنت)",
  "common.remove": "إزالة",
  "common.cancel": "إلغاء",
  "common.approve": "اعتماد",
  "common.reject": "رفض",
  "common.currency": "العملة",
  "common.total": "الإجمالي",
  "common.status": "الحالة",
  "common.actions": "إجراءات",
  "common.department": "القسم",
  "common.noCompany.eyebrow": "لا يوجد حساب شركة",
  "common.noCompany.headline": "هذه الجلسة غير مرتبطة بحساب شركة نشط.",
  "common.noCompany.body":
    "مساحة عمل المشتري تخص شركة لا شخصًا. سجّل الدخول بعضوية شركة نشطة لفتحها.",
  "common.noCompany.action": "تسجيل شركة",
  "common.readFailure.eyebrow": "تعذّرت قراءة سجلات الشركة",
  "common.readFailure.headline": "هذه المساحة مسجَّلة الدخول، لكن سجلاتها لم تُحمَّل.",
  "common.readFailure.body":
    "تم التعرّف على عضوية شركتك. أعد تحميل الصفحة لمحاولة القراءة مجددًا؛ تعذّر القراءة لا يعني أن الحساب غير موجود.",
  "common.readFailure.retry": "إعادة تحميل الصفحة",
  "common.browseCatalogue": "تصفّح الكتالوج",

  /* ── Money: the register ────────────────────────────────────────────────── */
  "money.byCurrency": "حسب العملة",
  "money.noConversion":
    "كل مبلغ معروض بالعملة التي سُجِّل بها. المنصة لا تحتفظ بأسعار صرف، فهذه وقائع منفصلة وليست إجماليًا واحدًا.",
  "money.nothingRecorded": "لا يوجد مسجَّل",
  "money.readAs": "مسجَّل دون عملة · يُقرأ بعملة {currency}، عملة اختصاص الشركة",

  /* ── Dashboard ──────────────────────────────────────────────────────────── */
  "dash.eyebrow": "نظرة عامة",
  "dash.spatial.eyebrow": "مشتريات تفاعلية",
  "dash.spatial.badge": "معاينة ثلاثية الأبعاد",
  "dash.spatial.title": "استكشف التجميعة حسب رمز الصنف",
  "dash.spatial.body":
    "اختر رقم القطعة من قائمة رموز الأصناف القياسية لتُميَّز القطعة المطابقة داخل التجميعة ثلاثية الأبعاد. تبقى القائمة مسار الشراء المعتمد.",
  "dash.spatial.action": "فتح المستكشف المكاني",
  "dash.desk.eyebrow": "مفتوح الآن",
  "dash.desk.heading": "ما هو مفتوح على مكتب هذه الشركة",
  "dash.desk.basis":
    "يحصي أوامر شراء هذه الشركة المنتظرة للاعتماد وطلبات عروض الأسعار التي ما زالت مفتوحة. هذه طوابير الشركة لا طوابير المستخدم وحده.",
  "dash.desk.clear.headline": "لا شيء ينتظر هذه الشركة.",
  "dash.desk.clear.body":
    "لا يوجد أمر شراء محتجز للاعتماد ولا طلب عرض سعر ما زال مفتوحًا. الطابور الذي يختفي عند فراغه يترك القارئ غير واثق من أنه عمل أصلًا، فيبقى هنا ويقول ذلك.",
  "dash.desk.clear.action": "إنشاء طلب عرض سعر",
  "dash.queue.approvals.one": "أمر شراء ينتظر الاعتماد",
  "dash.queue.approvals.other": "أوامر شراء تنتظر الاعتماد",
  "dash.queue.approvals.note": "محتجزة لدى معتمِد أو مدير في شركتك.",
  "dash.queue.rfqs.one": "طلب عرض سعر مفتوح",
  "dash.queue.rfqs.other": "طلبات عروض أسعار مفتوحة",
  "dash.queue.rfqs.note":
    "لا يُرسَل تنبيه عندما يسعّر المورّد أحدها، فمتابعة قائمة العروض مسؤولية المشتري.",
  "dash.lifetimeSpend": "إجمالي الإنفاق",
  "dash.lifetimeSpend.basis": "إجماليات الطلبات المدفوعة كما سُجِّلت، كل منها بعملته · دون تحويل",
  "dash.creditLimit": "الحد الائتماني",
  "dash.creditLimit.basis": "يُقرأ بعملة {currency}، عملة اختصاص الشركة",
  "dash.ordersToDate": "الطلبات حتى تاريخه",
  "dash.teamMembers": "أعضاء الفريق",
  "dash.recentOrders": "أحدث الطلبات",
  "dash.allOrders": "كل الطلبات",
  "dash.col.order": "الطلب",
  "dash.col.placed": "تاريخ الطلب",
  "dash.orders.empty.eyebrow": "لا يوجد مسجَّل",
  "dash.orders.empty.headline": "لم تضع هذه الشركة أي طلب بعد.",
  "dash.orders.empty.body":
    "الطلبات الصادرة من الكتالوج أو من عرض سعر قبِلته الشركة تُدرَج هنا، الأحدث أولًا.",
  "dash.orders.empty.action": "تصفّح كتالوج الأعمال",
  "dash.buyAgain": "اشترِ مجددًا",
  "dash.buyAgain.basis":
    "منتجات سبق لهذه الشركة طلبها · يُعاد تسعيرها من الكتالوج الحالي لا من الطلب القديم",
  "dash.buyAgain.lastOrdered": "آخر طلب ×{qty}",
  "dash.buyAgain.reorder": "إعادة الطلب",
  "dash.buyAgain.unavailable": "غير مدرَج",
  "dash.buyAgain.empty.eyebrow": "لا يوجد مسجَّل",
  "dash.buyAgain.empty.headline": "لا يوجد منتج سابق لإعادة طلبه.",
  "dash.buyAgain.empty.body":
    "المنتجات الواردة في طلبات هذه الشركة السابقة تظهر هنا حتى لا يبدأ الشراء المتكرر ببحث.",
  "dash.buyAgain.empty.action": "تصفّح كتالوج الأعمال",

  "status.order.PENDING_PAYMENT": "بانتظار السداد",
  "status.order.PAYMENT_CONFIRMED": "تأكد السداد",
  "status.order.CONFIRMED": "مؤكَّد",
  "status.order.PROCESSING": "قيد التجهيز",
  "status.order.SHIPPED": "تم الشحن",
  "status.order.OUT_FOR_DELIVERY": "خارج للتسليم",
  "status.order.DELIVERED": "تم التسليم",
  "status.order.CANCELLED": "ملغى",
  "status.order.REFUNDED": "مُسترَد",
  "status.order.RETURN_REQUESTED": "طلب إرجاع",
  "status.order.RETURNED": "مُرجَع",

  /* ── Approvals ──────────────────────────────────────────────────────────── */
  "approvals.eyebrow": "قيد العمل",
  "approvals.title": "الاعتمادات",
  "approvals.description": "أوامر الشراء التي تحتجزها سياسات الاعتماد في شركتك حتى يقرر أحدهم.",
  "approvals.basis": "مأخوذة من أحدث 100 أمر شراء أصدرتها هذه الشركة",
  "approvals.stat.awaiting": "بانتظار الاعتماد",
  "approvals.stat.approved": "معتمَدة",
  "approvals.stat.rejected": "مرفوضة",
  "approvals.stat.policies": "سياسات نشطة",
  "approvals.stat.basis":
    "المعتمَدة والمرفوضة تغطيان أحدث عشرة قرارات مدرجة أدناه، لا تاريخ الشركة كاملًا",
  "approvals.notApprover":
    "يمكنك قراءة هذا الطابور. أما اعتماد أمر شراء أو رفضه فيتطلب دور معتمِد أو مدير في هذه الشركة.",
  "approvals.pending.title": "بانتظار الاعتماد",
  "approvals.pending.basis": "الأقدم أولًا · كل إجمالي بالعملة التي صدر بها أمر الشراء",
  "approvals.col.po": "أمر الشراء",
  "approvals.col.waiting": "مدة الانتظار",
  "approvals.col.decision": "القرار",
  "approvals.col.outcome": "النتيجة",
  "approvals.requestedBy": "بطلب من {name}",
  "approvals.noNote": "بلا ملاحظة",
  "approvals.approverOnly": "للمعتمِدين فقط",
  "approvals.pending.empty.eyebrow": "الطابور خالٍ",
  "approvals.pending.empty.headline": "لا يوجد أمر شراء ينتظر قرارًا.",
  "approvals.pending.empty.body":
    "يصل أمر الشراء إلى هنا لحظة تجاوز قيمته أحد حدود الاعتماد في هذه الشركة.",
  "approvals.pending.empty.action": "مراجعة سياسات الاعتماد",
  "approvals.decided.title": "أحدث القرارات",
  "approvals.decided.basis": "أحدث عشرة قرارات، الأحدث أولًا",
  "approvals.allPos": "كل أوامر الشراء",
  "approvals.decided.empty.eyebrow": "لا يوجد مسجَّل",
  "approvals.decided.empty.headline": "لم يُعتمَد أو يُرفَض أي أمر شراء بعد.",
  "approvals.decided.empty.body":
    "كل قرار يُتَّخذ في هذه الصفحة يُكتب على أمر الشراء ويُدرَج هنا، الأحدث أولًا.",
  "approvals.decided.empty.action": "عرض كل أوامر الشراء",
  "approvals.outcome.orderedLabel": "معتمَد · تم الطلب",

  /* ── Quotes & RFQs ──────────────────────────────────────────────────────── */
  "quotes.eyebrow": "قيد العمل",
  "quotes.title": "عروض الأسعار والطلبات",
  "quotes.description": "الطلبات التي وجّهتها هذه الشركة إلى المورّدين، وما عاد منها.",
  "quotes.basis": "أحدث 50 طلبًا أصدرتها هذه الشركة، الأحدث أولًا",
  "quotes.stat.toReview": "عروض بانتظار المراجعة",
  "quotes.stat.awaiting": "بانتظار التسعير",
  "quotes.stat.accepted": "مقبولة",
  "quotes.stat.listed": "الطلبات المدرجة",
  "quotes.table.basis": "الإجماليات المعروضة بالعملة التي سعّر بها المورّد · دون تحويل",
  "quotes.col.rfq": "الطلب",
  "quotes.col.items": "البنود",
  "quotes.col.supplier": "المورّد",
  "quotes.col.quotedTotal": "الإجمالي المسعَّر",
  "quotes.col.created": "تاريخ الإنشاء",
  "quotes.needed": "مطلوب {date}",
  "quotes.moreItems": "+{count} أخرى",
  "quotes.noSupplier": "لم يُسنَد بعد",
  "quotes.notQuoted": "غير مسعَّر",
  "quotes.empty.eyebrow": "لا يوجد مسجَّل",
  "quotes.empty.headline": "لم توجّه هذه الشركة أي طلب إلى مورّد بعد.",
  "quotes.empty.body":
    "طلب عرض السعر يسأل المورّد أن يسعّر قائمة محددة من البنود والكميات. إرساله لا يلزم أحدًا، ولكل طرف أن يعتذر عنه.",
  "quotes.empty.action": "أنشئ أول طلب عرض سعر",

  /* ── RFQ detail ─────────────────────────────────────────────────────────── */
  "rfq.breadcrumb": "عروض الأسعار",
  "rfq.eyebrow": "طلب عرض سعر",
  "rfq.requiredBy": "صدر في {date} · مطلوب بحلول {required}",
  "rfq.noRequiredBy": "صدر في {date} · بلا تاريخ استحقاق محدَّد",
  "rfq.notes": "ملاحظات الطلب",
  "rfq.supplier.quoting": "المورّد المسعِّر",
  "rfq.supplier.none": "لم يُسنَد مورّد بعد",
  "rfq.supplier.noneBody": "يحمل الطلب مورّدًا واحدًا على الأكثر، يُسنَد بعد الإرسال.",
  "rfq.items.title": "بنود الطلب",
  "rfq.items.basis": "الكميات كما طُلبت · أسعار الوحدة كما سعّرها المورّد، بعملة {currency}",
  "rfq.col.item": "البند",
  "rfq.col.qty": "الكمية",
  "rfq.col.unitQuote": "سعر الوحدة",
  "rfq.col.lineTotal": "إجمالي البند",
  "rfq.notPriced": "غير مسعَّر",
  "rfq.quotedTotal": "الإجمالي المسعَّر",
  "rfq.noQuotedTotal": "لم يسعّر المورّد هذا الطلب، فلا يوجد إجمالي مسعَّر.",
  "rfq.items.empty.eyebrow": "لا يوجد مسجَّل",
  "rfq.items.empty.headline": "هذا الطلب بلا بنود.",
  "rfq.items.empty.body": "يحتاج الطلب إلى بند واحد وكمية على الأقل ليتمكن المورّد من تسعيره.",
  "rfq.items.empty.action": "العودة إلى عروض الأسعار",
  "rfq.decision.accept": "قبول العرض",
  "rfq.decision.decline": "الاعتذار",
  "rfq.decision.note":
    "القبول يسجّل موافقتك على السعر الذي عرضه المورّد ويُغلق هذا الطلب. لا يُرسِل رسالة إلى المورّد ولا يُنشئ طلبًا — أكّد معه مباشرة، ثم",
  "rfq.decision.noteLink": "أصدر أمر شراء",
  "rfq.decision.repriced":
    "بنود أمر الشراء يُعاد تسعيرها من الكتالوج، فالإجمالي المسعَّر أعلاه لا يُنقَل إليها.",
  "rfq.waiting":
    "بانتظار المورّد. لا يُرسَل تنبيه عند وصول التسعير، وهذه الصفحة هي مكان ظهور الجواب.",
  "rfq.messages": "الرسائل",
  "rfq.messages.window": "عرض أحدث {shown} من أصل {total} رسالة",
  "rfq.sender.you": "أنت",
  "rfq.sender.supplier": "المورّد",
  "rfq.sender.automated": "{platform} (آلي)",
  "rfq.sender.participant": "مشارك",
  "rfq.tier.standard": "مورّد قياسي",
  "rfq.tier.verified": "موثَّق",
  "rfq.tier.gold": "ذهبي",
  "rfq.tier.platinum": "بلاتيني",
  "rfq.deal.eyebrow": "سجل الصفقة",
  "rfq.deal.description": "قارن أحدث شروط المورّدين على أساس تجاري واحد، ثم امنح الطلب لعرض محدد.",
  "rfq.deal.requirements": "متطلبات المشتري",
  "rfq.deal.requirementsBasis": "البنود والكميات المطلوبة · تُحفظ عروض المورّدين منفصلة أدناه",
  "rfq.deal.comparisonEyebrow": "المقارنة التجارية",
  "rfq.deal.comparisonTitle": "سجل الصفقة",
  "rfq.deal.comparisonBasis":
    "أحدث مراجعات المورّدين · جميع الأرقام بعملة {currency} · بلا تحويل أسعار صرف",
  "rfq.deal.empty.eyebrow": "بانتظار العروض",
  "rfq.deal.empty.headline": "لم يرسل أي مورّد مدعو عرضًا بعد.",
  "rfq.deal.empty.body":
    "يبقى هذا الطلب الخاص ظاهرًا للمورّدين المدعوين فقط. وتظهر عروضهم الحالية هنا دون كشف شروط مورّد لآخر.",
  "rfq.deal.status.SUBMITTED": "جاهز للمراجعة",
  "rfq.deal.status.ACCEPTED": "ممنوح",
  "rfq.deal.status.REJECTED": "لم يُختر",
  "rfq.deal.status.WITHDRAWN": "مسحوب",
  "rfq.deal.status.EXPIRED": "منتهي",
  "rfq.deal.status.SUPERSEDED": "استُبدل",
  "rfq.deal.lowest": "أقل إجمالي نهائي",
  "rfq.deal.revision": "المراجعة {revision}",
  "rfq.deal.verified": "رُوجعت وثيقة {type} في {date}",
  "rfq.deal.net": "صافي البنود",
  "rfq.deal.vat": "ضريبة البنود",
  "rfq.deal.freight": "صافي الشحن",
  "rfq.deal.freightVat": "ضريبة الشحن",
  "rfq.deal.grandTotal": "الإجمالي النهائي",
  "rfq.deal.validUntil": "صالح حتى",
  "rfq.deal.leadTime": "مهلة التوريد",
  "rfq.deal.paymentTerms": "شروط الدفع",
  "rfq.deal.days": "{count} يومًا",
  "rfq.deal.dueNow": "مستحق عند الإصدار",
  "rfq.deal.netDays": "صافي {count} يومًا",
  "rfq.deal.lineDetail": "البنود المسعّرة",
  "rfq.deal.lineBasis": "مطابقة بكتالوج المورّد · الأسعار دون الضريبة حتى إجمالي البند",
  "rfq.deal.unitNet": "صافي الوحدة",
  "rfq.deal.vatRate": "نسبة الضريبة",
  "rfq.deal.expired": "تجاوزت هذه المراجعة مدة الصلاحية ولا يمكن منحها.",
  "rfq.deal.readOnly": "لا يمنح هذا العرض إلا منشئ الطلب أو مدير حالي للشركة.",
  "rfq.deal.poLinked": "مسودة أمر الشراء {po}",
  "rfq.deal.legacy.eyebrow": "سجل عرض قديم",
  "rfq.deal.legacy.body":
    "يبقى هذا السجل السابق لمورّد واحد مقروءًا، لكنه بلا بصمة تجارية ثابتة ولا يمكن منحه إلى مسودة أمر شراء.",
  "rfq.deal.award.open": "منح هذا العرض",
  "rfq.deal.award.title": "تأكيد منح الطلب لهذا المورّد",
  "rfq.deal.award.description":
    "امنح الطلب للمراجعة الحالية الدقيقة من {seller}، الصالحة حتى {validity}.",
  "rfq.deal.award.effectTitle": "ينشئ هذا مسودة أمر شراء فقط.",
  "rfq.deal.award.effectBody":
    "لا يضع طلبًا ولا يعتمد إنفاق الشركة ولا يأخذ دفعة. وتُغلق العروض الحالية المنافسة عند تسجيل المسودة.",
  "rfq.deal.award.confirm": "المنح وإنشاء مسودة أمر شراء",
  "rfq.deal.award.doneTitle": "سُجّل منح الطلب للمورّد.",
  "rfq.deal.award.doneBody": "تحمل مسودة أمر الشراء {po} الآن العرض المقبول كما هو.",
  "rfq.deal.award.doneBasis": "لم يوضع طلب ولم تؤخذ دفعة · تبقى المسودة في سجل أوامر الشراء",
  "rfq.deal.award.viewPo": "عرض مسودة أمر الشراء",
  "rfq.deal.award.errorTitle": "لم يُمنح العرض.",
  "rfq.deal.award.error.expired":
    "انتهت صلاحية العرض أو نافذة المنح. اطلب مراجعة جديدة من المورّد.",
  "rfq.deal.award.error.stale":
    "تغيّرت الشروط التجارية أو مُنح عرض آخر بالفعل. راجع سجل الصفقة المحدّث.",
  "rfq.deal.award.error.forbidden": "دورك الحالي في الشركة لا يجيز منح هذا الطلب.",
  "rfq.deal.award.error.failed":
    "تعذّر تسجيل المنح. لم تُنشأ مسودة أمر شراء؛ راجع السجل وحاول مجددًا.",

  /* ── New RFQ ────────────────────────────────────────────────────────────── */
  "newRfq.breadcrumbOverview": "نظرة عامة",
  "newRfq.breadcrumb": "طلب جديد",
  "newRfq.eyebrow": "طلب عرض سعر",
  "newRfq.title": "إنشاء طلب عرض سعر",
  "newRfq.description": "صِف ما تحتاجه وبأي كمية. المورّد يسعّره، ولا شيء يلزمك بإرساله.",
  "newRfq.section.request": "الطلب",
  "newRfq.field.subject": "الموضوع",
  "newRfq.field.subject.placeholder": "مثال: معدات سلامة لموقع إنشائي",
  "newRfq.field.category": "الفئة",
  "newRfq.field.category.select": "اختر فئة",

  "newRfq.unit.pcs": "قطعة",
  "newRfq.unit.boxes": "صندوق",
  "newRfq.unit.kg": "كجم",
  "newRfq.unit.liters": "لتر",
  "newRfq.unit.sets": "طقم",
  "newRfq.unit.meters": "متر",
  "newRfq.unit.bags": "كيس",
  "newRfq.unit.pallets": "منصة",
  "newRfq.field.category.other": "أخرى",
  "newRfq.field.category.placeholder": "مثال: السلامة ومعدات الوقاية",
  "newRfq.field.requiredBy": "مطلوب بحلول",
  "newRfq.field.responseDue": "آخر موعد لردود المورّدين",
  "newRfq.field.awardBy": "آخر موعد للمنح",
  "newRfq.deadlines.title": "المواعيد التجارية",
  "newRfq.deadlines.basis": "موعد الرد أولًا، ثم موعد المنح، ثم تاريخ التسليم المطلوب",
  "newRfq.suppliers.title": "دعوة المورّدين",
  "newRfq.suppliers.basis": "هذا طلب خاص. لا يراه ولا يسعّره إلا المورّدون المختارون هنا.",
  "newRfq.suppliers.search": "ابحث في المورّدين النشطين",
  "newRfq.suppliers.singleDisclosure":
    "يمكن إرسال طلب الكتالوج هذا سرًا إلى مورّده الحالي. أضف غيره عند الحاجة إلى مقارنة تنافسية.",
  "newRfq.suppliers.minimum": "اختر مورّدين اثنين على الأقل لطلب خاص قابل للمقارنة.",
  "newRfq.suppliers.selected": "المورّدون المختارون",
  "newRfq.suppliers.verified": "موثَّق",
  "newRfq.suppliers.remove": "إزالة {supplier}",
  "newRfq.suppliers.searching": "جارٍ البحث عن المورّدين…",
  "newRfq.suppliers.searchFailed": "البحث عن المورّدين غير متاح مؤقتًا.",
  "newRfq.suppliers.noResults": "لا يوجد مورّد نشط مطابق لهذا البحث.",
  "newRfq.suppliers.results": "نتائج بحث المورّدين",
  "newRfq.suppliers.ready": "تم اختيار {count} مورّدين",
  "newRfq.field.city": "مدينة التسليم",
  "newRfq.field.city.hint": "اختياري — يتيح للمورّد تسعير الشحن.",
  "newRfq.field.city.placeholder": "المدينة، الدولة",
  "newRfq.priority": "الأولوية",
  "newRfq.priority.basis":
    "تُسجَّل في ملاحظات الطلب ليقرأها المورّد · لا شيء يوجّه الطلب أو يحدد توقيته بحسب الأولوية",
  "newRfq.priority.normal": "عادية",
  "newRfq.priority.normal.desc": "شراء اعتيادي",
  "newRfq.priority.urgent": "عاجلة",
  "newRfq.priority.urgent.desc": "مطلوبة قريبًا — يُنبَّه المورّد",
  "newRfq.priority.critical": "حرجة",
  "newRfq.priority.critical.desc": "معطِّلة للعمل — يُنبَّه المورّد",
  "newRfq.items": "بنود الطلب",
  "newRfq.items.add": "إضافة بند",
  "newRfq.item": "البند {n}",
  "newRfq.item.remove": "إزالة البند {n}",
  "newRfq.field.description": "الوصف",
  "newRfq.field.description.placeholder": "مثال: خوذة سلامة EN397، قشرة صلبة، مقاسات متنوعة",
  "newRfq.field.quantity": "الكمية",
  "newRfq.field.unit": "الوحدة",
  "newRfq.field.target": "السعر المستهدف للوحدة",
  "newRfq.field.targetIn": "السعر المستهدف للوحدة ({currency})",
  "newRfq.field.target.hint":
    "لا توجد عملة محددة للشركة، فيُسجَّل السعر المستهدف لكل وحدة دون عملة.",
  "newRfq.field.specs": "المواصفات",
  "newRfq.field.specs.placeholder": "العلامة التجارية، الشهادات، اللون…",
  "newRfq.field.notes": "ملاحظات إضافية",
  "newRfq.field.notes.placeholder":
    "متطلبات التسليم، التغليف، شهادات المطابقة (ساسو، الحلال)، تفضيل الدفع…",
  "newRfq.basis":
    "يُسجَّل باسم هذه الشركة ويُتابَع في قائمة العروض · لا يوجد ضمان لوقت المراجعة أو الرد",
  "newRfq.submit": "إرسال الطلب",
  "newRfq.error.noItems": "أضف بندًا واحدًا على الأقل بوصف وكمية.",
  "newRfq.error.noSupplier": "اختر المورّد لهذا الطلب الخاص.",
  "newRfq.error.twoSuppliers": "اختر مورّدين اثنين على الأقل للمقارنة التنافسية.",
  "newRfq.error.deadlines": "رتّب مواعيد الرد والمنح والتسليم بهذا التسلسل.",
  "newRfq.error.failed": "تعذّر إرسال الطلب. حاول مرة أخرى.",
  "newRfq.done.eyebrow": "تم التسجيل",
  "newRfq.done.title": "سُجِّل طلب عرض السعر الخاص بك.",
  "newRfq.done.basis": "لا يوجد ضمان لوقت الرد ولا يُرسَل تذكير · يُتابَع الطلب في قائمة العروض",
  "newRfq.done.next": "ما الذي يحدث بعد ذلك",
  "newRfq.done.step1": "يُسجَّل الطلب باسم هذه الشركة",
  "newRfq.done.step2": "لا تصل الدعوة إلا إلى المورّدين الذين اخترتهم",
  "newRfq.done.step3": "تظهر العروض المقدمة معًا في سجل الصفقة",
  "newRfq.done.step4": "منح عرض محدد ينشئ مسودة أمر شراء",
  "newRfq.done.viewQuotes": "عرض الأسعار",
  "newRfq.done.backToOverview": "العودة إلى النظرة العامة",

  /* ── Purchase orders ────────────────────────────────────────────────────── */
  "po.eyebrow": "قيد العمل",
  "po.title": "أوامر الشراء",
  "po.description": "إصدار أوامر شراء منضبطة واعتمادها ووضعها لصالح {company}.",
  "po.basis": "مأخوذة من أحدث 100 أمر شراء أصدرتها هذه الشركة، الأحدث أولًا",
  "po.fromCart.title": "أمر الشراء يُبنى من بنود كتالوج حقيقية",
  "po.fromCart.body":
    "أضف المنتجات إلى السلة ثم أصدر أمر شراء للشركة منها. الإجمالي المُدخَل في المتصفح لا يُعتمَد قيمةً تجارية.",
  "po.fromCart.action": "إصدار أمر شراء من السلة",
  "po.stat.pending": "بانتظار الاعتماد",
  "po.stat.open": "أوامر مفتوحة",
  "po.stat.open.note": "مسودة أو منتظرة أو معتمَدة",
  "po.stat.orderedValue": "قيمة ما تم طلبه",
  "po.stat.orderedValue.basis":
    "أوامر الشراء الموضوعة ضمن النافذة أعلاه، كل منها بالعملة التي صدر بها · دون تحويل",
  "po.stat.listed": "الأوامر المدرجة",
  "po.table.basis": "كل قيمة هي الإجمالي الذي سعّره الخادم وحُفظ على أمر الشراء، بعملة الأمر نفسه",
  "po.col.number": "رقم الأمر",
  "po.col.lines": "البنود",
  "po.col.requester": "مُقدِّم الطلب",
  "po.col.value": "القيمة المعتمَدة",
  "po.col.required": "الاستحقاق",
  "po.lines.legacy": "أمر قديم بلا بنود — يجب إعادة إنشائه قبل وضعه",
  "po.lines.count.one": "بند منتج واحد",
  "po.lines.count.other": "{count} بنود منتجات",
  "po.noDate": "بلا تاريخ",
  "po.place": "وضع الطلب",
  "po.empty.eyebrow": "لا يوجد مسجَّل",
  "po.empty.headline": "لم تُصدِر هذه الشركة أي أمر شراء.",
  "po.empty.body":
    "أمر الشراء يُبنى من منتجات موجودة في السلة، فتأتي بنوده وأسعاره من الكتالوج لا من نموذج.",
  "po.empty.action": "تصفّح كتالوج الأعمال",
  "po.banner.recorded": "تم التسجيل.",
  "po.banner.failed": "لم يُسجَّل.",
  "po.banner.basis": "مكتوب على أمر الشراء وعلى مسار الاعتماد في هذه الشركة",
  "po.done.approve": "اعتُمد أمر الشراء.",
  "po.done.reject": "رُفض أمر الشراء.",
  "po.done.order": "وُضع الطلب.",
  "po.done.cancel": "أُلغي أمر الشراء.",
  "po.error.identity": "تعذّر تحديد أمر الشراء هذا. أعد تحميل الصفحة وحاول مرة أخرى.",
  "po.error.failed": "تعذّر إتمام الطلب. حاول مرة أخرى.",
  "po.status.draft": "مسودة",
  "po.status.pending": "بانتظار الاعتماد",
  "po.status.approved": "معتمَد",
  "po.status.ordered": "تم الطلب",
  "po.status.rejected": "مرفوض",
  "po.status.cancelled": "ملغى",

  /* ── New purchase order ─────────────────────────────────────────────────── */
  "newPo.breadcrumb": "جديد",
  "newPo.eyebrow": "أمر شراء",
  "newPo.title": "إصدار أمر شراء",
  "newPo.description": "يُبنى من بنود الكتالوج الموجودة في سلتك. كل سعر يحسمه الخادم.",
  "newPo.loading": "جارٍ تحميل بيانات الشراء الخاصة بالشركة…",
  "newPo.lines": "بنود الكتالوج",
  "newPo.lines.basis": "يُعاد اشتقاق البائع والسعر والأهلية من سجل المنتج عند الإرسال",
  "newPo.lines.count.one": "بند واحد",
  "newPo.lines.count.other": "{count} بنود",
  "newPo.displayedPrice": "السعر المعروض في السلة",
  "newPo.changeSelection": "تغيير الاختيار",
  "newPo.empty.eyebrow": "السلة فارغة",
  "newPo.empty.headline": "لا يوجد منتج في السلة لإصدار أمر شراء منه.",
  "newPo.empty.body":
    "أمر الشراء يُبنى من بنود كتالوج حقيقية، فيجب أن تحوي السلة منتجًا واحدًا على الأقل متاحًا للأعمال.",
  "newPo.empty.action": "تصفّح كتالوج الأعمال",
  "newPo.terms.currency": "عملة الشركة",
  "newPo.terms.role": "الدور",
  "newPo.terms.spendLimit": "حد الإنفاق",
  "newPo.terms.policyBased": "بحسب السياسة",
  "newPo.terms.payment": "شروط السداد",
  "newPo.terms.dueOnIssue": "مستحق عند الإصدار",
  "newPo.terms.net": "صافي {days} يومًا",
  "newPo.field.requiredBy": "مطلوب بحلول",
  "newPo.field.notes": "ملاحظات المشتري",
  "newPo.field.notes.placeholder": "تعليمات التسليم، مرجع المشروع، مركز التكلفة الداخلي…",
  "newPo.estimate": "تقدير السلة",
  "newPo.mixedCurrency":
    "بعض الأسعار المعروضة في السلة بعملة أخرى. لا يُخمَّن أي تحويل؛ الخادم يحسم سعر الأعمال بعملة الشركة.",
  "newPo.basis":
    "الإجمالي المعتمَد يُحسب من شرائح أسعار الأعمال الحالية وضريبة القيمة المضافة · لا يُقبل أي مبلغ من هذا المتصفح قيمةً تجارية",
  "newPo.notAllB2B": "أزل بنود الأفراد أو البنود مجهولة القناة قبل إصدار أمر شراء منضبط.",
  "newPo.submit": "إصدار أمر الشراء",
  "newPo.submitting": "جارٍ الإصدار…",
  "newPo.done.eyebrow": "تم الإصدار",
  "newPo.done.basis":
    "حُفظت بنود المنتجات وشرائح الأسعار وقواعد الضريبة لغرض الاعتماد · يُعاد فحص المخزون والشروط التجارية قبل وضع الطلب",
  "newPo.done.total": "الإجمالي المسعَّر من الخادم",
  "newPo.done.back": "العودة إلى أوامر الشراء",
  "newPo.unavailable": "حساب هذه الشركة غير متاح.",

  /* ── Billing ────────────────────────────────────────────────────────────── */
  "billing.eyebrow": "المالية",
  "billing.title": "الفوترة والفواتير",
  "billing.description": "الشروط الائتمانية والمكشوف والفواتير الضريبية لـ {company}.",
  "billing.credit.eyebrow": "الخط الائتماني · صافي {terms} يومًا",
  "billing.credit.none":
    "لا يوجد حد ائتماني مسجَّل لـ {company}. لا يوجد طلب ائتمان ذاتي الخدمة؛ يحدده مدير الحساب.",
  "billing.credit.limit": "الحد",
  "billing.credit.outstanding": "المستحق بعملة {currency}",
  "billing.credit.available": "المتاح",
  "billing.credit.meter": "{pct}٪ من الحد الائتماني بعملة {currency} مسحوب",
  "billing.credit.drawn": "{pct}٪ من الخط الائتماني مسحوب",
  "billing.credit.basis":
    "الحد الائتماني مسجَّل دون عملة ويُقرأ هنا بعملة {currency}، عملة اختصاص هذه الشركة. لا يُخصَم عليه إلا فواتير {currency}.",
  "billing.credit.uncovered":
    "غير محتسَب أعلاه: {amounts} مستحقة بعملات أخرى. لا يمكن قياسها على حد بعملة {currency} — فالمنصة لا تحتفظ بأسعار صرف — فتُذكَر منفصلة بدل أن تُحوَّل.",
  "billing.outstanding": "الرصيد المستحق",
  "billing.outstanding.clear": "لا يوجد مستحق.",
  "billing.outstanding.basis": "فواتير ضريبية غير مدفوعة، سطر لكل عملة · دون تحويل",
  "billing.outstanding.settle":
    "تُسدَّد الفواتير المستحقة بحوالة بنكية مقابل رقم الفاتورة. الدفع الإلكتروني غير موصول.",
  "billing.aging.title": "أعمار الديون حسب العملة",
  "billing.aging.basis":
    "إجماليات الفواتير غير المدفوعة موزَّعة بحسب الأيام بعد تاريخ الاستحقاق · لا تُجمَع العملات ببعضها أبدًا",
  "billing.bucket.current": "جارية",
  "billing.bucket.1to30": "1–30 يومًا",
  "billing.bucket.31to60": "31–60 يومًا",
  "billing.bucket.60plus": "أكثر من 60 يومًا",
  "billing.aging.empty.eyebrow": "لا يوجد مستحق",
  "billing.aging.empty.headline": "كل فاتورة ضريبية صدرت لهذه الشركة مسدَّدة.",
  "billing.aging.empty.body":
    "الفاتورة غير المدفوعة تُوضَع هنا بحسب المدة التي تجاوزت بها تاريخ استحقاقها.",
  "billing.invoices.title": "الفواتير الضريبية",
  "billing.invoices.basis":
    "كل فاتورة صدرت على طلبات هذه الشركة، الأحدث أولًا · عمود المبلغ لا يشمل الضريبة، ولها عمودها",
  "billing.col.invoice": "رقم الفاتورة",
  "billing.col.po": "أمر الشراء",
  "billing.col.issued": "الإصدار",
  "billing.col.due": "الاستحقاق",
  "billing.col.amount": "المبلغ",
  "billing.col.vat": "الضريبة",
  "billing.col.file": "الملف",
  "billing.noPo": "بلا أمر شراء",
  "billing.noFile": "لا يوجد ملف",
  "billing.downloadPdf": "تنزيل الفاتورة {number} بصيغة PDF",
  "billing.status.paid": "مدفوعة",
  "billing.status.due": "مستحقة",
  "billing.status.overdue": "متأخرة",
  "billing.invoices.empty.eyebrow": "لا يوجد مسجَّل",
  "billing.invoices.empty.headline": "لم تصدر أي فاتورة ضريبية لهذه الشركة.",
  "billing.invoices.empty.body":
    "الفواتير الضريبية لا تصدر تلقائيًا. اطلبها من جهة التواصل الخاصة بحسابك وتُدرَج هنا بعد إصدارها.",
  "billing.invoices.empty.action": "عرض أوامر الشراء",

  /* ── Spend analytics ────────────────────────────────────────────────────── */
  "analytics.eyebrow": "المالية",
  "analytics.title": "تحليلات الإنفاق",
  "analytics.description": "المشتريات المعتمَدة والموضوعة في {company}، بعملة {currency}.",
  "analytics.basis": "أوامر الشراء المعتمَدة والموضوعة، بعملة {currency} · {excluded}",
  "analytics.excluded.none": "كل أوامر الشراء التي أصدرتها هذه الشركة بهذه العملة",
  "analytics.excluded.one": "أمر شراء واحد صادر بعملة أخرى غير محتسَب",
  "analytics.excluded.other": "{count} أوامر شراء صادرة بعملات أخرى غير محتسَبة",
  "analytics.committed": "الإنفاق الملتزَم به",
  "analytics.committed.basis": "أوامر الشراء المعتمَدة والموضوعة",
  "analytics.thisMonth": "هذا الشهر",
  "analytics.thisMonth.basis": "الشهر الميلادي حتى تاريخه",
  "analytics.awaiting": "بانتظار الاعتماد",
  "analytics.awaiting.basis": "غير ملتزَم به بعد",
  "analytics.byDept": "الإنفاق حسب القسم",
  "analytics.byDept.basis": "القسم مأخوذ من عضوية كل مُقدِّم طلب في الشركة",
  "analytics.monthly": "الإنفاق الشهري",
  "analytics.monthly.basis": "آخر ستة أشهر ميلادية، بحسب تاريخ إصدار كل أمر شراء",
  "analytics.meterLabel": "الإنفاق الملتزَم به لـ {name}",
  "analytics.empty.eyebrow": "لا يوجد التزام",
  "analytics.empty.headline": "لم يُعتمَد أو يوضَع أي أمر شراء بعد.",
  "analytics.empty.body":
    "يُقاس الإنفاق من أوامر الشراء المعتمَدة والموضوعة فقط، فتمتلئ هذه الصفحة مع أول الاعتمادات.",
  "analytics.empty.action": "عرض طابور الاعتماد",
  "analytics.month.jan": "يناير",
  "analytics.month.feb": "فبراير",
  "analytics.month.mar": "مارس",
  "analytics.month.apr": "أبريل",
  "analytics.month.may": "مايو",
  "analytics.month.jun": "يونيو",
  "analytics.month.jul": "يوليو",
  "analytics.month.aug": "أغسطس",
  "analytics.month.sep": "سبتمبر",
  "analytics.month.oct": "أكتوبر",
  "analytics.month.nov": "نوفمبر",
  "analytics.month.dec": "ديسمبر",

  /* ── Team ───────────────────────────────────────────────────────────────── */
  "team.eyebrow": "الإدارة",
  "team.title": "الفريق والصلاحيات",
  "team.description": "من يحق له الشراء نيابة عن {company}، وإلى أي قيمة.",
  /* English, by the standing product decision, for the sentences added or
     rewritten here. The three `.desc` lines used to carry a settled Arabic
     rendering of a VAGUER claim ("full access", "above a buyer's spend limit");
     they now state exactly which gate admits which role, and an Arabic sentence
     describing the older, looser rule beside an English one describing the
     enforced rule would be the two languages disagreeing about authority. */
  "team.roles": "ما الذي يستطيعه كل دور",
  "team.role.admin": "مدير",
  "team.role.admin.desc":
    "يدعو الزملاء ويحدّد كل دور وحد إنفاق، ويكتب سياسات الاعتماد، ويضيف مواقع التسليم، وله اعتماد أي أمر شراء أياً كانت السياسة الحاكمة له.",
  "team.role.admin.cannot": "لا يعتمد أمر الشراء الذي رفعه بنفسه ما دام في الفريق معتمِد آخر.",
  "team.role.approver": "معتمِد",
  "team.role.approver.desc":
    "يعتمد ويرفض أوامر الشراء التي تسمّي السياسةُ الحاكمة دورَه لها، وأي أمر لا تغطّيه سياسة. ويصدر الأوامر أو يلغيها دون التقيّد بحد إنفاق.",
  "team.role.approver.cannot":
    "لا يدعو زميلاً، ولا يغيّر دوراً أو حد إنفاق، ولا يكتب سياسة، ولا يضيف موقع تسليم.",
  "team.role.buyer": "مشترٍ",
  "team.role.buyer.desc":
    "يرفع طلبات عروض الأسعار وأوامر الشراء، ويصدر أوامره أو يلغيها في حدود الإنفاق المسجَّل عليه.",
  "team.role.buyer.cannot":
    "لا يعتمد شيئاً ولا يرفضه، بما في ذلك طلبه هو، ولا يصدر أمراً يتجاوز حد إنفاقه.",
  "team.roles.basis":
    "مقروء من البوابات التي يفرضها الخادم: إجراءات الفريق والسياسات ومواقع التسليم لا تقبل إلا مديراً، ومسار أمر الشراء يحسم الاعتماد بالدور الذي تسمّيه السياسة الحاكمة",
  "team.readOnly":
    "يمكنك قراءة هذه الصفحة لا تغييرها. لا يدعو زميلاً أو يغيّر دوراً أو حد إنفاق أو يسحب صلاحية إلا مدير الشركة.",
  "team.invite": "دعوة عضو",
  "team.invite.name": "الاسم الكامل",
  "team.invite.email": "البريد المهني",
  "team.invite.role": "الدور",
  "team.invite.spendLimit": "حد الإنفاق ({currency})",
  "team.invite.spendLimit.hint": "اتركه فارغًا لبلا حد.",
  "team.invite.basis": "القسم اختياري · ينضم العضو المدعو بحالة معلَّقة حتى يعيّن كلمة مرور",
  "team.invite.submit": "إرسال الدعوة",
  "team.members": "الأعضاء",
  "team.members.basis":
    "حدود الإنفاق مسجَّلة دون عملة وتُقرأ بعملة {currency}، عملة اختصاص هذه الشركة",
  "team.members.pending.one": "دعوة واحدة معلَّقة",
  "team.members.pending.other": "{count} دعوات معلَّقة",
  "team.col.member": "العضو",
  "team.col.role": "الدور",
  "team.col.since": "مقيَّد منذ",
  "team.col.spendLimit": "حد الإنفاق",
  "team.col.access": "الوصول",
  "team.status.invited": "مدعو",
  "team.status.invited.hint": "لم يعيّن كلمة مرور بعد",
  "team.status.active": "نشط",
  "team.status.suspended": "موقوف",
  "team.status.revoked": "صلاحية مسحوبة",
  "team.suspend": "إيقاف",
  "team.revoke": "سحب الصلاحية",
  "team.reactivate": "إعادة التفعيل",
  "team.resend": "إعادة إرسال الدعوة",
  "team.resend.sent": "أُعيد إرسال الدعوة.",
  "team.resend.notSent":
    "تعذّر إرسال الدعوة لأن إرسال البريد غير مهيّأ في هذا النشر. ولم يتغيّر شيء بشأن العضو.",
  "team.resend.notOpen":
    "لم تعد هناك دعوة مفتوحة لهذا الزميل، فلم يُرسَل شيء. ربما قبِلها بالفعل، أو لم يعد حساب الشركة نشطاً.",
  "team.resend.accepted": "سبق أن عيّن هذا الزميل كلمة مرور، فلا شيء لإعادة إرساله.",
  "team.resend.notPending": "هذه العضوية غير نشطة، فلم تُرسَل دعوة. أعِد تفعيلها أولاً.",
  "team.resend.notFound": "لم تعد هذه العضوية مقيَّدة على سجل الشركة.",
  "team.empty.eyebrow": "لا يوجد مسجَّل",
  "team.empty.headline": "لا يوجد في هذه الشركة عضو غير مديرها.",
  "team.empty.body":
    "ادعُ زميلًا أعلاه؛ ينضم بحالة معلَّقة حتى يعيّن كلمة مرور، ولا يشتري إلا ضمن حد الإنفاق المسجَّل عليه.",
  "team.empty.action": "قراءة سياسات الاعتماد",

  /* ── Company ────────────────────────────────────────────────────────────── */
  "company.eyebrow": "الإدارة",
  "company.basis": "{city}، {country} · فُتح حساب الشركة في {opened}",
  "company.status.active": "موثَّقة ونشطة",
  "company.status.pending": "بانتظار التوثيق",
  "company.status.suspended": "موقوفة",
  "company.registration": "بيانات التسجيل",
  "company.cr": "رقم السجل التجاري",
  "company.vat": "الرقم الضريبي",
  "company.industry": "القطاع",
  "company.size": "حجم الشركة",
  "company.paymentTerms": "شروط السداد",
  "company.paymentTerms.unit": "يومًا صافي",
  "company.paymentTerms.prepaid": "دفع مسبق",
  "company.lifetimeSpend": "إجمالي الإنفاق",
  "company.lifetimeSpend.basis": "الطلبات المدفوعة فقط، كل منها بعملته · دون تحويل",
  "company.counts": "الطلبات · أوامر الشراء · طلبات العروض",
  "company.counts.basis": "كل السجلات التي تحملها هذه الشركة، لا نافذة منها",
  "company.team": "الفريق",
  "company.team.manage": "إدارة الفريق",
  "company.team.unknown": "عضو غير معروف",
  "company.team.noEmail": "لا يوجد بريد مسجَّل",
  "company.sites": "مواقع التسليم",
  "company.sites.manage": "إدارة المواقع",
  "company.sites.empty.eyebrow": "لا يوجد مسجَّل",
  "company.sites.empty.headline": "لم يُسجَّل أي موقع تسليم لهذه الشركة.",
  "company.sites.empty.body":
    "يُشحن الطلب إلى موقع مسجَّل، فيلزم موقع واحد على الأقل قبل وضع أي طلب.",
  "company.sites.empty.action": "إضافة موقع تسليم",

  /* ── Delivery sites ─────────────────────────────────────────────────────── */
  "sites.eyebrow": "الإدارة",
  "sites.title": "مواقع التسليم",
  "sites.description": "المواقع التي يمكن شحن طلبات هذه الشركة إليها.",
  "sites.add": "إضافة موقع",
  "sites.field.label": "اسم الموقع",
  "sites.field.label.placeholder": "مثال: المستودع الرئيسي",
  "sites.field.line1": "العنوان، السطر الأول",
  "sites.field.line2": "العنوان، السطر الثاني",
  "sites.field.optional": "اختياري.",
  "sites.field.city": "المدينة",
  "sites.field.country": "الدولة",
  "sites.field.postal": "الرمز البريدي",
  "sites.submit": "إضافة الموقع",
  "sites.default": "الافتراضي",
  "sites.setDefault": "تعيينه افتراضيًا",
  "sites.deleteConfirm": "هل تريد إزالة موقع التسليم «{name}»؟ لا يمكن التراجع عن ذلك.",
  "sites.empty.eyebrow": "لا يوجد مسجَّل",
  "sites.empty.headline": "لم يُسجَّل أي موقع تسليم لهذه الشركة.",
  "sites.empty.body":
    "يُشحن الطلب إلى موقع مسجَّل، فيلزم موقع واحد على الأقل قبل وضع أي طلب. يضيف المواقعَ مديرُ الشركة.",
  "sites.empty.action": "فتح ملف الشركة",
  "sites.country.AE": "الإمارات العربية المتحدة",
  "sites.country.SA": "المملكة العربية السعودية",
  "sites.country.QA": "قطر",
  "sites.country.KW": "الكويت",
  "sites.country.OM": "عُمان",
  "sites.country.BH": "البحرين",

  /* ── Approval policies ──────────────────────────────────────────────────── */
  "policies.eyebrow": "الإدارة",
  "policies.title": "سياسات الاعتماد",
  "policies.description": "احتجاز أمر الشراء للتوقيع متى تجاوزت قيمته حدًا معينًا.",
  "policies.new": "سياسة جديدة",
  "policies.field.name": "اسم السياسة",
  "policies.field.name.placeholder": "مثال: الطلبات مرتفعة القيمة",
  "policies.field.threshold": "الحد ({currency})",
  "policies.field.approver": "من يوقّع",
  "policies.approver.approver": "يوقّع المعتمِد",
  "policies.approver.admin": "يوقّع المدير",
  "policies.submit": "إضافة السياسة",
  "policies.requiredAbove": "يلزم اعتماد {role} لما يتجاوز",
  "policies.active": "نشطة",
  "policies.off": "متوقفة",
  "policies.enable": "تفعيل",
  "policies.disable": "إيقاف",
  "policies.basis":
    "كل حد مسجَّل بالعملة التي تحفظها سياسته · يُوجَّه أمر الشراء بحسب السياسة التي يتجاوز حدها",
  "policies.empty.eyebrow": "لا يوجد مسجَّل",
  "policies.empty.headline": "لا توجد سياسة اعتماد مهيّأة لهذه الشركة.",
  "policies.empty.body":
    "ما دام لا حد قائم، فكل أمر شراء تصدره هذه الشركة يمكن وضعه دون مراجعة ثانية.",
  "policies.empty.action": "معرفة من يملك الاعتماد",
  "policies.role.admin": "مدير",
  "policies.role.approver": "معتمِد",

  /* ── Requisition lists ──────────────────────────────────────────────────── */
  "lists.eyebrow": "قيد العمل",
  "lists.title": "قوائم الطلب المتكرر",
  "lists.description":
    "السلال التي تشتريها هذه الشركة دوريًا، ويُعاد تسعيرها من الكتالوج في كل مرة.",
  "lists.new": "قائمة جديدة",

  "lists.banner.basis": "مكتوب على قائمة الطلب هذه · ويُعاد تسعيره من الكتالوج عند إعادة الطلب",
  "lists.field.name": "اسم القائمة",
  "lists.field.name.placeholder": "مثال: تجديد معدات الوقاية الشهري",
  "lists.create": "إنشاء القائمة",
  "lists.items.one": "بند واحد",
  "lists.items.other": "{count} بنود",
  "lists.delete": "حذف القائمة {name}",
  "lists.deleteConfirm": "هل تريد حذف قائمة الطلب «{name}» وكل بنودها؟ لا يمكن التراجع عن ذلك.",
  "lists.emptyList": "هذه القائمة لا تحمل شيئًا بعد — أضف منتجًا برمز SKU أدناه.",
  "lists.removeItem": "إزالة {item} من {list}",
  "lists.removeItemConfirm": "هل تريد إزالة «{item}» من «{list}»؟ لا يمكن التراجع عن ذلك.",
  "lists.addBySku": "إضافة برمز SKU",
  "lists.quantity": "الكمية",
  "lists.addToList": "إضافة هذا الرمز إلى {name}",
  "lists.basis": "يُعاد التسعير من الكتالوج الحالي عند إعادة الطلب",
  "lists.reorder": "إعادة الطلب",
  "lists.reorder.enabled": "إضافة كل بنود الكتالوج في هذه القائمة إلى السلة",
  "lists.reorder.disabled":
    "لا شيء لإعادة طلبه — لا يوجد بند في هذه القائمة مرتبط بمنتج في الكتالوج",
  "lists.reorder.failed": "تعذّر إعادة تسعير هذه القائمة.",
  "lists.reorder.incomplete": "كانت استجابة التسعير ناقصة، فلم يُضَف شيء إلى السلة.",
  "lists.empty.eyebrow": "لا يوجد مسجَّل",
  "lists.empty.headline": "لم تُحفظ أي قائمة طلب متكرر بعد.",
  "lists.empty.body":
    "تحمل القائمة رموز المنتجات والكميات التي تشتريها هذه الشركة دوريًا. إعادة طلبها تعيد تسعير كل بند من الكتالوج الحالي بدل تكرار سعر قديم.",
  "lists.empty.action": "تصفّح كتالوج الأعمال",

  /* ── RFQ status labels ──────────────────────────────────────────────────── */
  "status.rfq.DRAFT": "مسودة",
  "status.rfq.SUBMITTED": "مُرسَل",
  "status.rfq.UNDER_REVIEW": "قيد المراجعة",
  "status.rfq.QUOTED": "وصل عرض السعر",
  "status.rfq.NEGOTIATING": "قيد التفاوض",
  "status.rfq.ACCEPTED": "مقبول",
  "status.rfq.REJECTED": "مرفوض",
  "status.rfq.EXPIRED": "منتهي الصلاحية",
  "status.rfq.CANCELLED": "ملغى",

  /* ── Server-action outcomes ────────────────────────────────────────────── */
  "act.list.noCompany": "سجّل الدخول بحساب شركة لإنشاء قوائم الطلب المتكرر.",
  "act.list.needName": "أعطِ القائمة اسمًا.",
  "act.list.created": "أُنشئت القائمة «{name}».",
  "act.list.skuUnavailable": "لم يعد {sku} متاحًا للطلب عبر حسابات الأعمال، فلم يُضَف إلى القائمة.",
  "act.list.itemAdded": "أُضيف {name} إلى القائمة.",
  "act.list.itemFreeText": "{sku} غير موجود في الكتالوج، فأُضيف كسطر نصي حر.",
  "act.companyComplete.signIn": "سجّل الدخول مرة أخرى لاستكمال ملف الشركة.",
  "act.companyComplete.value": "راجِع هذه القيمة.",
  "act.companyComplete.fields": "راجِع الحقول المحددة.",
  "act.companyComplete.ownerOnly": "لا يستطيع استكمال هذا الملف إلا مالك الشركة النشط.",
  "act.companyComplete.wrongState":
    "لم تعد هذه الشركة بانتظار استكمال الملف. حدّث الصفحة للاطلاع على حالتها الحالية.",
  "act.companyComplete.duplicate":
    "رقم السجل أو الرقم الضريبي مستخدم بالفعل لشركة أخرى في هذه الدولة.",
  "act.companyComplete.failed": "تعذّر إرسال الملف. لم تتغير بيانات شركتك.",
  "act.team.adminOnly": "لا يستطيع دعوة عضو إلا مدير الشركة.",
  "act.team.needNameEmail": "الاسم والبريد المهني مطلوبان معًا.",
  "act.team.emailInvalid": "أدخل بريدًا إلكترونيًا صحيحًا.",
  "act.team.roleInvalid": "اختر أحد أدوار الشركة الثلاثة.",
  "act.team.spendPositive": "حد الإنفاق يجب أن يكون رقمًا موجبًا، أو فارغًا لبلا حد.",
  "act.team.emailTaken": "هذا البريد الإلكتروني مسجَّل بالفعل.",
  "act.team.alreadyInvited":
    "سبق أن دُعي هذا الزميل ولم يعيّن كلمة مرور بعد. استخدم «إعادة إرسال الدعوة» في صفّه بدلاً من ذلك.",
  "act.team.failed": "تعذّرت دعوة العضو. حاول مرة أخرى.",
  "act.team.inviteSent": "أُرسلت رسالة دعوة إلى {email}.",
  "act.team.inviteNotSent":
    "أُضيف {email} ويظهر بحالة «مدعو» حتى يعيّن كلمة مرور. لم تُرسَل رسالة دعوة لأن إرسال البريد غير مهيّأ في هذا النشر.",
  "act.sites.adminOnly": "لا يستطيع إدارة مواقع التسليم إلا مدير الشركة.",
  "act.sites.required": "اسم الموقع وسطر العنوان والمدينة مطلوبة جميعًا.",
  "act.sites.added": "أُضيف «{label}» موقعَ تسليم.",
  "act.policies.adminOnly": "لا يستطيع إدارة سياسات الاعتماد إلا مدير الشركة.",
  "act.policies.needName": "أعطِ السياسة اسمًا.",
  "act.policies.needThreshold": "أدخل حدًا أكبر من صفر.",
  "act.policies.added": "أُضيفت السياسة «{name}».",
  "act.rfq.invalid": "تعذّرت قراءة الطلب. راجع البنود والكميات وحاول مرة أخرى.",
  "act.rfq.dateInvalid": "أدخل تاريخ استحقاق صحيحًا.",
  "act.rfq.failed": "تعذّر إنشاء الطلب.",

  /* ── Business registration ──────────────────────────────────────────────── */
  "register.eyebrow": "سوق الأعمال",
  "register.title": "اجمع مشتريات شركتك في مكان واحد.",
  "register.titleAlt": "Buy for your company on {platform}.",
  "register.lead":
    "سجّل شركتك لطلب عروض الأسعار من الموردين وإصدار أوامر الشراء وإدارة المشترين وربط كل اعتماد بحساب شركة واحد.",
  "register.process.title": "من تسجيل الشركة إلى مساحة عمل جاهزة للشراء",
  "register.process.company": "سجّل الشركة",
  "register.process.company.desc": "أضف بيانات الشركة القانونية ورقم السجل التجاري.",
  "register.process.review": "تراجع Avenick السجل",
  "register.process.review.desc": "يبقى حساب الشركة قيد الانتظار حتى يُتحقق من تسجيله.",
  "register.process.open": "تُفتح مساحة عمل المشتري",
  "register.process.open.desc":
    "تستخدم الحسابات المعتمدة أسعار الأعمال وأوامر الشراء وسياسات الاعتماد وحسابات الفريق.",
  "register.process.basis":
    "لا يُوعَد بمدة محددة للمراجعة. سجّل الدخول في أي وقت لمعرفة الحالة الحالية.",
  "register.requirements.title": "جهّز هذه البيانات",
  "register.requirements.cr": "السجل التجاري",
  "register.requirements.cr.desc": "رقم التسجيل كما يظهر تمامًا في سجل الشركة.",
  "register.requirements.admin": "بيانات المدير",
  "register.requirements.admin.desc": "البريد المهني وبيانات الاتصال لأول مدير لحساب الشركة.",
  "register.requirements.location": "موقع التسجيل",
  "register.requirements.location.desc": "الدولة والمدينة المسجّلة فيهما الشركة.",
  "register.plate.eyebrow": "السجل",
  "register.plate.line": "حساب شركة واحد. مسار اعتماد واحد. وكل رقم بالعملة التي سُجِّل بها.",
  "register.feature.pricing": "أسعار الأعمال",
  "register.feature.pricing.desc": "أسعار مبنية على الكمية حيثما نشرها المورّد.",
  "register.feature.po": "أوامر الشراء",
  "register.feature.po.desc": "إصدار أوامر الشراء وتوجيهها ووضعها مع مسار اعتماد.",
  "register.feature.team": "إدارة الفريق",
  "register.feature.team.desc": "أضف مشترين بحدود إنفاق مرتبطة بالدور.",
  "register.feature.terms": "شروط السداد",
  "register.feature.terms.desc": "تُطبَّق الشروط المعتمدة لشركتك عند الدفع.",
  "register.signedIn.title": "يبقى حسابك الشخصي منفصلًا",
  "register.signedIn.body":
    "أنشئ مساحة عمل للأعمال أو انضم إليها باستخدام تسجيل الدخول نفسه. تبقى الطلبات الشخصية ومشتريات الشركة في أقسام منفصلة.",
  "register.existing.title": "إنشاء مساحة عمل أعمال منفصلة",
  "register.existing.body":
    "يبقى {email} تسجيل دخولك الشخصي ويصبح أول مسؤول عن مساحة العمل. لا حاجة إلى بريد إلكتروني أو كلمة مرور ثانية.",
  "register.existing.join": "الانضمام إلى شركة مسجلة بدلًا من ذلك",
  "register.existing.form.title": "أضف مساحة عمل شركتك",
  "register.existing.form.body":
    "أدخل بيانات الشركة فقط. تُستخدم هويتك الحالية كمالك لمساحة العمل دون تغيير الحساب الشخصي.",
  "register.existing.submit": "إنشاء مساحة عمل الأعمال",
  "register.existing.error.session": "تعذر التحقق من جلستك. سجّل الدخول مرة أخرى ثم أعد المحاولة.",
  "register.existing.error.inactive":
    "هذا الحساب الشخصي غير نشط، لذلك لا يمكن إضافة مساحة عمل أعمال.",
  "register.existing.error.joinPending":
    "لهذا الحساب طلب انضمام إلى شركة بالفعل. افتح صفحة الانضمام لمراجعة حالته.",
  "register.existing.error.validation": "تحقق من بيانات الشركة المميزة ثم أعد المحاولة.",
  "register.existing.error.companyExists":
    "هذه الشركة مسجلة بالفعل. استخدم خيار الانضمام إلى شركة قائمة.",
  "register.existing.error.eligibility": "هذا الحساب مرتبط بالفعل بمساحة عمل أعمال أو طلب انضمام.",
  "register.existing.error.duplicate": "بيانات الشركة هذه مسجلة بالفعل.",
  "register.signOut": "تسجيل الخروج",
  "register.form.title": "إنشاء حساب أعمال",
  "register.form.body":
    "أضف سجل الشركة أولًا، ثم أنشئ حساب المدير. ويمكن استكمال الحقول الاختيارية لاحقًا.",
  "register.section.company": "الشركة",
  "register.section.admin": "مدير الشركة",
  "register.field.nameEn": "اسم الشركة (بالإنجليزية)",
  "register.field.nameAr": "اسم الشركة (بالعربية) — اختياري",
  "register.field.nameAr.placeholder": "اسم الشركة بالعربية",
  "register.field.cr": "رقم السجل التجاري",
  "register.field.vat": "الرقم الضريبي — اختياري",
  "register.field.vat.hint": "أضفه الآن لتصدر الفواتير الضريبية عليه.",
  "register.field.industry": "القطاع",
  "register.field.industry.select": "اختر قطاعًا",
  "register.field.size": "حجم الشركة",
  "register.field.size.select": "اختر حجم الشركة",
  "register.field.country": "الدولة",
  "register.field.country.select": "اختر دولة",
  "register.field.city": "المدينة",
  "register.field.firstName": "الاسم الأول",
  "register.field.lastName": "اسم العائلة",
  "register.field.email": "البريد المهني",
  "register.field.phone": "الهاتف — اختياري",
  "register.field.phone.hint": "بصيغة دولية، مثال ‎+9715xxxxxxx.",
  "register.field.password": "كلمة المرور",
  "register.field.password.hint": "ثمانية أحرف على الأقل، مع حرف كبير ورقم.",
  "register.field.language": "اللغة المفضلة",
  "register.submit": "إنشاء حساب الأعمال",
  "register.submit.basis": "تُراجَع كل الحسابات قبل تفعيل أسعار الأعمال والشروط الائتمانية",
  "register.haveAccount": "لديك حساب بالفعل؟",
  "register.signIn": "تسجيل الدخول",
  "register.signInInstead": "تسجيل الدخول بدلاً من ذلك",
  "register.pending.title": "{company} بانتظار التوثيق",
  "register.pending.body":
    "أُنشئ حساب الشركة في {date} وهو قيد المراجعة. تتحقق {platform} من السجل التجاري قبل تفعيل أسعار الأعمال وأوامر الشراء والشروط الائتمانية وحسابات الفريق، فتبقى مساحة عمل المشتري مغلقة حتى ذلك الحين.",
  "register.pending.body2":
    "لا شيء آخر لتقديمه ولا حاجة للتسجيل مرة أخرى — تفتح هذه الصفحة مساحة العمل فور اعتماد الشركة.",
  "register.suspended.title": "{company} غير نشطة",
  "register.suspended.closed":
    "حساب هذه الشركة مغلق، فمساحة عمل المشتري غير متاحة. التسوّق الشخصي غير متأثر.",
  "register.suspended.body":
    "حساب هذه الشركة موقوف، فمساحة عمل المشتري غير متاحة. التسوّق الشخصي غير متأثر.",
  "register.inactive.title": "وصولك إلى {company} غير مفعَّل",
  "register.inactive.body":
    "الشركة نشطة لكن عضويتك ليست كذلك. يستطيع مدير الشركة إعادة تفعيلها أو استعادة دورك كمشترٍ إن جرى تغييره.",
  "register.support": "اسأل الدعم عن هذا الحساب",
  "register.submitted.title": "تم إرسال طلب التسجيل",
  "register.submitted.body":
    "أُنشئت الشركة وحساب مديرها. يُراجَع حساب الشركة الجديد قبل تفعيل أسعار الأعمال وأوامر الشراء والشروط الائتمانية.",
  "register.submitted.body2": "سجّل الدخول لقراءة حالة توثيق الشركة الحالية.",
  "register.error.origin": "التسجيل غير متاح مؤقتًا: تعذّر تحديد أصل التطبيق.",
  "register.error.unreachable": "تعذّر الوصول إلى خدمة التسجيل. حاول مرة أخرى بعد قليل.",
  "register.error.http": "فشل التسجيل (HTTP {status}). حاول مرة أخرى.",
  "register.created": "أُنشئ حساب الأعمال (حالة الشركة: {status}). سجّل الدخول للمتابعة.",
  "register.industry.INDUSTRIAL_SUPPLIES": "التوريدات الصناعية",
  "register.industry.ELECTRONICS": "الإلكترونيات",
  "register.industry.OFFICE_SUPPLIES": "المستلزمات المكتبية",
  "register.industry.SAFETY_PPE": "السلامة ومعدات الوقاية",
  "register.industry.FOOD_HOSPITALITY": "الأغذية والضيافة",
  "register.industry.BUILDING_MATERIALS": "مواد البناء",
  "register.industry.HEALTHCARE": "الرعاية الصحية",
  "register.industry.RETAIL": "التجزئة",
  "register.industry.MANUFACTURING": "التصنيع",
  "register.industry.TECHNOLOGY": "التقنية",
  "register.industry.OTHER": "أخرى",
  "register.size.MICRO": "متناهية الصغر — 1–9 موظفين",
  "register.size.SMALL": "صغيرة — 10–49 موظفًا",
  "register.size.MEDIUM": "متوسطة — 50–249 موظفًا",
  "register.size.LARGE": "كبيرة — 250–999 موظفًا",
  "register.size.ENTERPRISE": "مؤسسة — أكثر من 1,000 موظف",
  "register.language.AR": "العربية",
  "register.language.EN": "English — الإنجليزية",
  "register.created.unreported": "غير مُبلَّغ عنها",

  /* ── شاشة حالة الطلب ─────────────────────────────────────────────────── */
  "status.eyebrow": "حالة الطلب",
  "status.pill.review": "قيد المراجعة",
  "status.lead":
    "أُنشئ حساب الشركة وهو لدى {platform} للتحقق. تُفتح مساحة عمل المشتري عند الموافقة — ولا شيء ينتظر منك.",
  "status.filed.submitted": "تاريخ استلام الطلب",
  "status.filed.cr": "السجل التجاري",
  "status.filed.country": "بلد التسجيل",
  "status.filed.basis":
    "هذه هي القيم المقدَّمة مع الطلب. اذكر رقم السجل التجاري إذا راسلت الدعم بشأن هذا الحساب.",
  "status.stages": "أين وصل الطلب",
  "status.current": "الحالية",
  "status.step.received": "استُلم الطلب",
  "status.step.received.desc":
    "أُنشئ حساب الشركة وحساب مديرها. يمكنك تسجيل الدخول اليوم — المغلق هو مساحة عمل المشتري وحدها.",
  "status.step.review": "التحقق قيد المراجعة",
  "status.step.review.desc":
    "تتحقق {platform} من السجل التجاري لدى السوق التي أصدرته. لا يوجد ما يلزم تقديمه بعد ذلك.",
  "status.step.open": "فتح مساحة عمل المشتري",
  "status.step.open.desc":
    "تُفعَّل أسعار الأعمال وأوامر الشراء وسياسات الاعتماد وحدود الإنفاق وحسابات الفريق. سجّل الدخول كالمعتاد وتتحول هذه الصفحة إلى مساحة العمل.",
  "status.next": "ما الذي يحدث بعد ذلك",
  "status.next.nothingToDo":
    "لا شيء ينتظر منك. لا مستند ولا دفعة ولا تسجيل ثانٍ: أي طلب ثانٍ سيُرفض لأن رقم السجل التجاري هذا مُقدَّم بالفعل.",
  "status.next.noEta":
    "لا وعد بمدة مراجعة. تُعتمَد الشركة بعد التحقق من سجلها التجاري، لا وفق جدول زمني.",
  "status.next.returning":
    "يمكنك إغلاق هذه الصفحة. تسجيل الدخول مرة أخرى يعيدك إلى هنا حتى تُعتمَد الشركة، ثم إلى مساحة العمل مباشرة بعدها.",
  /* ── /b2b/join: الانضمام إلى شركة مسجَّلة بالفعل ───────────────────────── */
  "meta.join": "الانضمام إلى شركتك",
  "join.eyebrow": "مستخدم إضافي",
  "join.title": "انضم إلى شركة مسجَّلة على المنصّة",
  "join.lead":
    "شركتك مسجَّلة على {platform}. قدّم طلبك ببريدك المهني، ويقرّر المدير الذي سجّل الشركة قبولك من عدمه.",
  "join.gates.title": "ما الذي يجب أن يتحقّق",
  "join.gates.cr": "أن يطابق رقم السجل التجاري شركة مسجَّلة هنا بالفعل.",
  "join.gates.domain": "أن يكون بريدك على نطاق معترف به لتلك الشركة.",
  "join.gates.email": "أن تؤكّد هذا العنوان باتّباع رابط نرسله إليه.",
  "join.gates.admin": "أن يوافق أحد مديري الشركة. لا يظهر لك شيء قبل ذلك.",
  "join.cr": "رقم السجل التجاري",
  "join.cr.hint": "سجل الشركة التجاري كما هو مطبوع على شهادة التسجيل.",
  "join.country": "بلد التسجيل",
  "join.country.hint": "الجهة الوطنية التي أصدرت السجل. رقم السجل لا يعرّف الشركة إلا داخل سوقها.",
  "join.firstName": "الاسم الأول",
  "join.lastName": "اسم العائلة",
  "join.email": "البريد الإلكتروني المهني",
  "join.email.hint": "يجب أن يكون على نطاق الشركة نفسه. لن يُقبل بريد شخصي.",
  "join.phone": "رقم الجوال",
  "join.phone.hint": "اختياري. بصيغة دولية، مثل ‎+9715xxxxxxx.",
  "join.department": "القسم",
  "join.role": "طبيعة عملك",
  "join.role.hint": "إشارة للمدير فقط. هو من يحدّد الدور الذي تُمنحه فعلياً.",
  "join.language": "اللغة المفضَّلة",
  "join.password": "كلمة المرور",
  "join.password.hint": "8 أحرف على الأقل، مع حرف لاتيني كبير ورقم.",
  "join.basis": "لا يمنح هذا النموذج أي صلاحية. يبقى الحساب غير مفعَّل حتى يوافق أحد مديري الشركة.",
  "join.submit": "تقديم طلب الانضمام",
  "join.submitted.body":
    "إن كان بإمكان تلك الشركة قبول طلب من هذا العنوان، فرسالة التأكيد في طريقها إليه.",
  "join.instead": "شركتك غير مسجَّلة بعد؟",
  "join.instead.link": "سجّل الشركة بدلاً من ذلك",
  "join.error.origin": "تعذّر على هذا النشر تحديد عنوانه الخاص، فلم يُرسَل الطلب.",
  "join.error.unreachable": "تعذّر إرسال الطلب. حاول مرة أخرى.",
  "join.error.http": "رُفض الطلب (HTTP {status}).",
  "register.joinInstead": "هل سجّلها زميل لك بالفعل؟",
  "register.joinInstead.link": "انضم إلى حساب الشركة القائم",
  /* ── قائمة طلبات الانضمام في /b2b/team ─────────────────────────────────── */
  "act.join.adminOnly": "لا يقرّر من ينضم إلا مدير الشركة.",
  "act.join.roleInvalid": "اختر أحد أدوار الشركة الثلاثة.",
  "act.join.notFound": "هذا الطلب لم يعد متاحاً.",
  "act.join.notConfirmed": "لم يؤكّد هذا الشخص بريده الإلكتروني بعد، فلا يمكن قبوله.",
  "act.join.alreadyDecided": "سبق البتّ في هذا الطلب.",
  "act.join.failed": "تعذّر إتمام الطلب. حاول مرة أخرى.",
  "act.join.approved": "تمت الموافقة. يستطيع الآن تسجيل الدخول والشراء نيابة عن الشركة.",
  "act.join.approvedNotNotified":
    "تمت الموافقة، ويستطيع الآن تسجيل الدخول — لكن تعذّر إرسال أي بريد، فأبلغ {email} مباشرة، وإلا فلا سبيل له لمعرفة ذلك.",
  "act.join.rejected": "رُفض الطلب. لم تُمنح له أي صلاحية، ولا يمكن إضافته من الآن إلا بدعوة.",
  "team.join.title": "طلبات الانضمام",
  "team.join.basis":
    "أشخاص وصلوا إلى هذه الشركة عبر رقم سجلها التجاري. لا يملك أحد منهم أي صلاحية حتى توافق عليه.",
  "team.join.askedFor": "طلب الانضمام بصفة {role}",
  "team.join.awaitingYou": "بانتظارك",
  "team.join.awaitingEmail": "بانتظاره",
  "team.join.awaitingEmail.detail":
    "لم يؤكّد بريده الإلكتروني بعد. ولا يُطلب منك شيء حتى يفعل ذلك.",
  "team.join.role": "القبول بصفة",
  "team.join.approve": "موافقة",
  "team.join.reject": "رفض",
  "team.join.reason": "السبب (اختياري)",
  "team.join.reason.hint": "يُسجَّل مع القرار. ولا يُرسل إلى مقدّم الطلب.",
};

export const B2B_MESSAGES = { en, ar } as const;

/** The translator signature. Matches next-intl's `t(key, values)` shape. */
export type B2BT = (key: B2BKey, values?: Record<string, string | number>) => string;

/**
 * Build a translator for a locale.
 *
 * Interpolation is `{name}`, the ICU-lite subset next-intl uses for simple
 * substitution, so folding this catalogue into the shared message tree needs no
 * edit to any call site. Plurals are two explicit keys (`.one` / `.other`)
 * chosen by the caller rather than an ICU plural, because Arabic has six plural
 * categories and a two-form ICU rule written by an English speaker is wrong in
 * Arabic more often than it is right — the pages here only ever distinguish "one"
 * from "more than one", and they say so.
 */
export function b2bT(locale: string | undefined): B2BT {
  const dict: Record<B2BKey, string> = locale === "ar" ? ar : en;
  return (key, values) => {
    const template = dict[key] ?? en[key] ?? key;
    if (!values) return template;
    return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : whole,
    );
  };
}
