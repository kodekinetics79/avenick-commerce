/**
 * The checkout, purchase-order and reorder refusals a buyer may be told
 * verbatim. Anything not listed here (Prisma, SQL, connection strings, a bug)
 * must be logged and answered with a generic sentence.
 *
 * Patterns are anchored on the service's own wording, never on keywords: an
 * internal error that merely mentions "price" or "account" is still internal.
 */
const EXACT = new Set([
  "Idempotency-Key was already used for a different request",
  "Order must contain at least one item",
  "Customer account is not active",
  "This account is not permitted to place customer orders",
  "An active current company membership is required",
  "An active verified company membership is required for B2B checkout",
  "B2B orders must be created through the governed purchase-order workflow",
  "Purchase orders must be placed through the governed purchase-order workflow",
  "Purchase orders can only be used for B2B checkout",
  "Purchase order is not approved for this company",
  "Governed purchase-order lines do not match the checkout request",
  "Governed purchase-order total does not match the approved commercial snapshot",
  "Configured VAT rate is invalid",
  "Promotion changed while the order was being submitted",
  "Promotion changed to coupon-only while the order was being submitted",
  "Promotion eligibility changed while the order was being submitted",
  "Promotion usage limit has been reached",
  "Promotion usage limit has been reached for this account",
  "Promotion campaign budget has been reached",
  "Coupon changed while the order was being submitted",
  "Coupon usage limit has been reached",
  "Coupon usage limit has been reached for this account",
  "Coupon code is invalid or inactive",
  "Coupon promotion is not active for this order",
  "Coupon promotion campaign budget has been reached",
  "Coupon is not eligible for this order",
  "Coupon cannot be combined with the better active promotion",
  "Purchase order not found",
  "Transition is not allowed",
  "Approver role required",
  "Maker/checker control: you cannot approve your own purchase order",
  "Purchase order changed concurrently; reload and retry",
  "Only the requester or a current approver can cancel this purchase order",
  "Only the requester or a current approver can place this purchase order",
  "Only an approved purchase order can be placed",
  "Legacy header-only purchase orders cannot be placed; recreate the PO with product lines",
  "Delivery site not found for this company",
  "Delivery site must be selected before placement is claimed",
  "Purchase order delivery site is already fixed",
  "Purchase order must contain at least one product line",
  "Purchase-order quantity must be a positive whole number within the checkout limit",
  "Combined purchase-order quantity exceeds the checkout limit",
  "Combined requisition quantity exceeds the checkout limit",
  "A requisition product is no longer available for B2B ordering",
]);

const PATTERNS = [
  /^Product \S+ is (?:unavailable|not available for B2B purchasing)$/,
  /^Seller for ".+" is unavailable$/,
  /^".+" is not available for B2[BC] ordering$/,
  /^Selected variant is unavailable for ".+"$/,
  /^Select a product variant for ".+"$/,
  /^Select a variant for ".+" before reordering$/,
  /^Minimum order quantity for ".+" is \d+$/,
  /^Requested quantity for ".+" exceeds checkout limit$/,
  /^Insufficient stock for ".+"(?: \((?:-?\d+ available, \d+ requested|reserved by a concurrent order)\))?$/,
  /^No active B2[BC] price for ".+" in [A-Z]{3}$/,
  /^No active B2B [A-Z]{3} price for ".+"$/,
  /^Configured VAT rate for ".+" is invalid$/,
  /^VAT rate mismatch for ".+": the price row is configured at .+ Correct the price row before this order can be placed\.$/,
  /^(?:No VAT jurisdiction is configured for delivery destination|Order has no delivery destination and) .+; this order cannot be priced$/,
  /^Approval requires COMPANY_[A-Z]+$/,
  /^(?:Commercial terms changed for .+|Approval policy or approved total changed); the purchase order has been returned for approval$/,
  /^Cannot finalize placement from [a-z_]+ status$/,
  /^Cannot confirm a mock payment for a [a-z_]+ order$/,
];

// Matched by name so a route test that replaces @avenick/database still works.
const ERROR_NAMES = new Set([
  "ShippingZoneUnavailableError",
  "ShippingZoneAmbiguousError",
  "ShippingRateUnavailableError",
]);

export function isCommerceRefusal(error: unknown): error is Error {
  if (!(error instanceof Error)) return false;
  return ERROR_NAMES.has(error.name) || EXACT.has(error.message) || PATTERNS.some((p) => p.test(error.message));
}

/** The quote-decision refusals a buyer may be told verbatim, on the same rule. */
const RFQ_DECISION = new Set([
  "Expected quote version is required",
  "Expected quote fingerprint is required",
  "An explicit supplier quote award is required for an invited RFQ",
  "This request has quotes from more than one supplier. Open it in the buyer portal to compare them and accept one.",
  "This quote has details the app cannot show. Open it in the buyer portal to review and accept it.",
  "Only quoted RFQs can be accepted or rejected",
  "Quote changed since it was viewed; review the latest quote before deciding",
  "RFQ changed concurrently; reload and retry",
  "Idempotency-Key was already used for a different request",
  "Another supplier quote has already been accepted",
  "This RFQ is no longer open for a supplier award",
  "Only a submitted supplier quote can be accepted",
  "The supplier invitation is no longer awardable",
  "This supplier quote has expired",
  "This RFQ has expired",
  "The RFQ award deadline has passed",
  "The quoted seller is no longer active",
  "RFQ requirements changed after this quote was submitted",
  "A mapped seller product is no longer available for this quote",
]);

export function isRfqDecisionRefusal(error: unknown): error is Error {
  return error instanceof Error && RFQ_DECISION.has(error.message);
}
