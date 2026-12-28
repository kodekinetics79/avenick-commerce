"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fetchBackendJson } from "@/lib/backend";

import { getPersonalRfqActor, getPersonalRfqProductSeed } from "./personal-rfq";

export type PersonalRfqActionState = {
  error?: string;
  rfqId?: string;
  decided?: "ACCEPTED" | "REJECTED";
};

const CreatePersonalRfqSchema = z.object({
  productId: z.string().trim().max(128).optional(),
  inviteSellerIds: z.array(z.string().trim().min(1).max(128)).min(1).max(3).refine((ids) => new Set(ids).size === ids.length),
  responseDueAt: z.string().trim().min(1).max(40),
  awardByAt: z.string().trim().min(1).max(40),
  nameEn: z.string().trim().min(2).max(300),
  quantity: z.coerce.number().int().positive().max(1_000_000),
  itemNotes: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(2_000).optional(),
  requiredBy: z.string().trim().max(40).optional(),
  currency: z.enum(["AED", "SAR", "QAR", "KWD", "OMR", "BHD", "USD"]),
});

const DecidePersonalRfqSchema = z.object({
  rfqId: z.string().trim().min(1).max(128),
  expectedQuoteVersion: z.coerce.number().int().nonnegative(),
  decision: z.enum(["ACCEPTED", "REJECTED"]),
  quoteId: z.string().trim().min(1).max(128).optional(),
  expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
});

function errorMessage(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : "";
  if (/RFQ not found|Only quoted RFQs|Quote changed|changed concurrently/i.test(message)) return message;
  return fallback;
}

/** Create a single buyer-owned RFQ. There is intentionally no companyId here. */
export async function submitPersonalRfq(
  _previous: PersonalRfqActionState,
  formData: FormData,
): Promise<PersonalRfqActionState> {
  const actor = await getPersonalRfqActor();
  if (!actor) return { error: "Sign in to request a quote." };

  const parsed = CreatePersonalRfqSchema.safeParse({
    productId: formData.get("productId") || undefined,
    inviteSellerIds: formData.getAll("inviteSellerIds"),
    responseDueAt: formData.get("responseDueAt"),
    awardByAt: formData.get("awardByAt"),
    nameEn: formData.get("nameEn"),
    quantity: formData.get("quantity"),
    itemNotes: formData.get("itemNotes") || undefined,
    notes: formData.get("notes") || undefined,
    requiredBy: formData.get("requiredBy") || undefined,
    currency: formData.get("currency") || "AED",
  });
  if (!parsed.success) return { error: "Choose 1–3 suppliers and check the item, quantity, and deadlines." };

  const requiredBy = parsed.data.requiredBy ? new Date(parsed.data.requiredBy) : undefined;
  if (requiredBy && Number.isNaN(requiredBy.getTime())) return { error: "Enter a valid required-by date." };

  const responseDueAt = new Date(parsed.data.responseDueAt);
  const awardByAt = new Date(parsed.data.awardByAt);
  if (!Number.isFinite(responseDueAt.getTime()) || responseDueAt.getTime() <= Date.now()
    || !Number.isFinite(awardByAt.getTime()) || awardByAt <= responseDueAt
    || (requiredBy && requiredBy <= awardByAt)) {
    return { error: "Choose a future response deadline, then an award deadline, then a later delivery date." };
  }

  let nameEn = parsed.data.nameEn;
  let productId: string | undefined;
  if (parsed.data.productId) {
    const product = await getPersonalRfqProductSeed(parsed.data.productId);
    if (!product) return { error: "The selected product is no longer available for a quote." };
    nameEn = product.nameEn;
    productId = product.id;
  }

  try {
    const rfq = await fetchBackendJson<{ id: string }>("/api/v1/rfqs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        currency: parsed.data.currency,
        inviteSellerIds: parsed.data.inviteSellerIds,
        responseDueAt: responseDueAt.toISOString(),
        awardByAt: awardByAt.toISOString(),
        notes: parsed.data.notes,
        ...(requiredBy ? { requiredBy: requiredBy.toISOString() } : {}),
        items: [{ nameEn, quantity: parsed.data.quantity, notes: parsed.data.itemNotes, productId }],
      }),
    });
    revalidatePath("/quotes");
    return { rfqId: rfq.id };
  } catch (error) {
    return { error: errorMessage(error, "We could not create that quote request. Please try again.") };
  }
}

/** Accept or reject only the caller's personal RFQ; company scope is never supplied. */
export async function decidePersonalRfq(
  _previous: PersonalRfqActionState,
  formData: FormData,
): Promise<PersonalRfqActionState> {
  const actor = await getPersonalRfqActor();
  if (!actor) return { error: "Sign in to update this quote." };

  const parsed = DecidePersonalRfqSchema.safeParse({
    rfqId: formData.get("rfqId"),
    expectedQuoteVersion: formData.get("expectedQuoteVersion"),
    decision: formData.get("decision"),
    quoteId: formData.get("quoteId") || undefined,
    expectedFingerprint: formData.get("expectedFingerprint") || undefined,
  });
  if (!parsed.success) return { error: "This quote could not be identified. Return to your quotes and try again." };

  try {
    await fetchBackendJson(`/api/v1/rfqs/${encodeURIComponent(parsed.data.rfqId)}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        decision: parsed.data.decision,
        expectedQuoteVersion: parsed.data.expectedQuoteVersion,
        ...(parsed.data.quoteId ? { quoteId: parsed.data.quoteId, expectedFingerprint: parsed.data.expectedFingerprint } : {}),
      }),
    });
    revalidatePath("/quotes");
    revalidatePath(`/quotes/${parsed.data.rfqId}`);
    return { decided: parsed.data.decision };
  } catch (error) {
    return { error: errorMessage(error, "We could not update this quote. Please refresh and try again.") };
  }
}
