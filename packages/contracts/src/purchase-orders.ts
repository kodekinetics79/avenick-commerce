import { z } from "zod";
import { CurrencySchema } from "./enums";
import { IdempotencyKeySchema } from "./orders";

export const CreatePurchaseOrderHeadersSchema = z.object({ "idempotency-key": IdempotencyKeySchema });
export const CreatePurchaseOrderRequestSchema = z.object({
  items: z.array(z.object({
    productId: z.string().min(1).max(128),
    variantId: z.string().min(1).max(128).optional(),
    quantity: z.number().int().positive().max(100000),
  })).min(1).max(500),
  currency: CurrencySchema,
  notes: z.string().trim().max(2000).optional(),
  requiredDate: z.string().date().optional(),
  deliverySiteId: z.string().min(1).max(128).optional(),
});
