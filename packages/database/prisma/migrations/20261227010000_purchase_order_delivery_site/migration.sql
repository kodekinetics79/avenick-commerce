ALTER TABLE "PurchaseOrder"
  ADD COLUMN "deliverySiteId" TEXT,
  ADD COLUMN "deliverySite" JSONB;

-- Preserve the recorded destination even when its Address is edited or deleted.
-- A legacy PO may first select a destination while claiming placement.
CREATE FUNCTION "guard_purchase_order_delivery_site"() RETURNS trigger AS $$
BEGIN
  IF (OLD."deliverySite" IS NOT NULL OR OLD."status" IN ('PLACING', 'ORDERED')) AND (
    NEW."deliverySite" IS DISTINCT FROM OLD."deliverySite"
    OR NEW."deliverySiteId" IS DISTINCT FROM OLD."deliverySiteId"
  ) THEN
    RAISE EXCEPTION 'purchase order delivery site snapshot is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PurchaseOrder_delivery_site_guard"
  BEFORE UPDATE ON "PurchaseOrder"
  FOR EACH ROW EXECUTE FUNCTION "guard_purchase_order_delivery_site"();
