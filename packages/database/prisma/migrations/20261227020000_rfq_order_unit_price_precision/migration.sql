-- Expand unit-price precision to match RFQQuoteItem and PurchaseOrderItem.
-- Both types retain ten integer digits; existing values are preserved exactly.
-- Quote line totals, VAT and commission settlement amounts remain cent-rounded.
ALTER TABLE "OrderItem"
  ALTER COLUMN "unitPrice" TYPE DECIMAL(14,4);
