/**
 * Every migration this build expects the database to have applied.
 *
 * Generated from prisma/migrations and COMMITTED, rather than read from disk at
 * runtime: a Next.js server bundle does not ship the migrations directory, so a
 * runtime read would find nothing and report "no drift" on every deployment —
 * the check would be permanently, silently green.
 *
 * migration-manifest.regression.test.ts asserts this list still equals the
 * directory, so adding a migration without regenerating fails CI instead of
 * quietly shrinking what the drift probe is able to notice.
 *
 * Regenerate with: pnpm --filter @avenick/database db:manifest
 */
export const EXPECTED_MIGRATIONS: readonly string[] = [
  "20260530234542_init_avenick_schema",
  "20260601010030_add_requisition_lists",
  "20260601012214_add_product_reviews",
  "20260601013412_add_support_tickets",
  "20260601015750_fk_index_coverage",
  "20260601020742_add_shipments_returns",
  "20260601021629_add_perf_tracking",
  "20260601140830_add_saved_views",
  "20260703004406_add_order_idempotency_key",
  "20260730234500_enforce_catalog_display_price_uniqueness",
  "20260813014500_pilot_commerce_control_plane",
  "20260813020500_governed_purchase_order_lines",
  "20260813050000_fenced_integration_leases",
  "20260813143000_po_approval_and_order_fingerprints",
  "20260813170000_integration_runtime_integrity",
  "20260813183000_minimize_order_fingerprint",
  "20260813193000_refund_clawback_and_po_placing",
  "20260813210000_variant_refund_commercial_truth",
  "20260813213000_rfq_quote_version",
  "20260813223000_company_integration_routing",
  "20260814160000_real_catalog_discovery_search",
  "20260903200000_shipping_zones",
  "20260905120000_product_view_signal",
  "20260905130000_mobile_identity_and_sessions",
  "20260905140000_user_sessions_valid_after",
  "20260905150000_order_vat_component_split",
  "20260905180000_company_registration_evidence",
  "20260906060000_reconcile_registration_evidence",
  "20260907120000_company_join_requests",
  "20260930010000_complete_fk_index_coverage",
  "20260930011000_commerce_write_guards",
  "20260930012000_multi_supplier_rfq_foundation",
  "20261205190000_zatca_seller_scoped_invoices",
  "20261205210000_payout_beneficiary_hardening",
  "20261205220000_reconcile_tax_invoice_updated_at_default",
  "20261205230000_product_datasheet_document_type",
  "20261206033000_product_image_provenance",
  "20261206060000_remove_persisted_demo_content",
  "20261206080000_repair_plymouth_source_taxonomy",
  "20261206090000_finish_plymouth_brand_repair",
  "20261209233000_product_document_reviewed_file",
  "20261226190000_seller_support_workspace",
  "20261227010000_personal_rfq_invitations",
  "20261227010000_purchase_order_delivery_site",
  "20261227011000_personal_rfq_request_scope",
  "20261227020000_rfq_order_unit_price_precision",
  "20261228030000_rfq_po_creation_idempotency",
  "20261228120000_user_terms_acceptance",
  "20261229100000_payout_receivable_deducted",
  "20261229130000_audit_view_action",
  "20261229150000_return_resaleable",
  "20261229160000_commerce_closure_records",
  "20261229170000_video_ad_campaigns",
  "20261229170000_zatca_self_onboarding",
];
