export { db } from "./client";
export * from "@prisma/client";
export * from "./services/listing-health";
export * from "./services/products";
export { TRADING_SELLER_WHERE, TRADING_SELLER_SELECT, isSellerTrading } from "./services/seller-visibility";
export * from "./services/storefront-sections";
export * from "./services/product-signals";
export * from "./services/recommendations";
export * from "./services/seller-catalog";
export * from "./services/orders";
export * from "./services/shipping-zones";
export * from "./services/seller-order-projections";
export * from "./services/secure-checkout";
export * from "./services/checkout-invariants";
export * from "./services/payments";
export * from "./services/zatca-invoices";
export * from "./services/zatca-profile";
export * from "./services/zatca-issuance";
export * from "./services/zatca-onboarding";
export * from "./services/zatca-admin";
export { submitDocument, submitDueDocuments } from "./services/zatca-submission";
export type { ZatcaMessage } from "./zatca/api";
export * from "./services/seller-fulfillment";
export { ShipmentFulfillmentRequiredError } from "./services/shipment-fulfillment-guard";
export * from "./services/seller-shipments";
export * from "./services/shipment-policy";
export * from "./services/b2b-purchase-orders";
export * from "./services/promotions";
// Node-only pilot catalog ingestion is intentionally NOT re-exported here.
// Customer/seller middleware imports this shared barrel; exporting the importer
// would pull node:crypto/bcrypt into browser/edge bundles. Admin and CLI callers
// use the explicit @avenick/database/pilot-catalog subpath instead.
export * from "./services/integrations";
export * from "./services/integration-worker";
export * from "./services/integration-policy";
export * from "./services/integration-routing";
export * from "./services/erp-adapter";
export * from "./services/inventory";
export * from "./services/admin";
export * from "./services/audit";
export * from "./services/admin-quotes";
export * from "./services/health";
export * from "./services/migration-state";
export * from "./services/finance";
export * from "./services/settlements";
export * from "./services/seller-receivables";
export * from "./services/order-sales";
export * from "./services/workflow";
export * from "./services/customer-returns";
export * from "./services/warehouse";
export * from "./services/analytics";
export * from "./services/rfq";
export * from "./services/rfq-invitations";
export * from "./services/rfq-buyer-read";
export * from "./services/seller-rfq-read";
export * from "./services/data-rights";
export * from "./services/seller-registration";
export * from "./services/seller-settings";
export * from "./services/seller-traffic";
export * from "./services/seller-reports";
export * from "./services/seller-payout-statements";
export * from "./services/seller-documents";
export * from "./services/company-documents";
export * from "./services/seller-staff";
export * from "./services/unaccepted-invite";
export * from "./services/product-compliance";
export * from "./services/messaging";
export * from "./services/product-reviews";
export * from "./services/admin-operations";
export * from "./services/support";
export * from "./services/ad-campaigns";

// Resilience layer: circuit breaker, timeouts/retries, and cache fallback that
// keep reads available and writes fail-fast when Postgres is degraded.
export {
  resilient,
  dbCircuitState,
  CircuitOpenError,
  DbTimeoutError,
  type ResilienceConfig,
  type ResilientOptions,
} from "./resilience";
export {
  cachedRead,
  setCacheStore,
  type CacheStore,
  type CacheEntry,
  type CachedResult,
} from "./cache";
export { installRedisCacheStore } from "./redis-cache-store";
export { read, write, type ReadOptions } from "./resilient-ops";
export * from "./services/notifications";
