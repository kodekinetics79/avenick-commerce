import type { z } from "zod";

import type { CreateRfqRequestSchema, RfqDetailSchema } from "@avenick/contracts";
import { PUBLIC_CATALOG_SELLER, createRFQ, findPersonalRfqCreationReplay, db, getRFQForBuyer, listPersonalRfqSellers } from "@avenick/database";

import { V1Error, notFound } from "../_lib/errors";
import type { Principal } from "../_lib/principal";
import { toRfqDetail, type RfqDetailRow } from "./rfq-projection";

type CreateRfqRequest = z.infer<typeof CreateRfqRequestSchema>;
type RfqDetail = z.infer<typeof RfqDetailSchema>;

/**
 * Creating a request for quote, and reading one back.
 *
 * `createRFQ`, `getRFQsForBuyer` and `getRFQForBuyer` are the wired buyer
 * services and they own the writes, the ordering, the message window and — the
 * part that matters most — the visibility predicate. Nothing here re-states
 * "this personal RFQ is mine"; the services take the ids and build it,
 * which is why there is exactly one definition of who may read an RFQ.
 */

/**
 * A product an RFQ line may reference.
 *
 * The same visibility rule the catalogue listing applies, minus the channel:
 * an RFQ is precisely how a buyer asks about something they cannot simply add
 * to a basket, so `isB2CEnabled` must NOT gate it — that flag is false on every
 * pilot row and gating here would make "Request a quote" refuse the entire
 * catalogue it exists to serve.
 */
const QUOTABLE_PRODUCT = {
  deletedAt: null,
  status: "ACTIVE",
  isPubliclyDiscoverable: true,
  seller: PUBLIC_CATALOG_SELLER,
} as const;

/**
 * Read one RFQ through the buyer service, or answer nothing.
 *
 * This personal API deliberately ignores company membership. Company RFQs use /api/b2b.
 */
export async function readRfqDetail(input: {
  rfqId: string;
  principal: Principal;
}): Promise<RfqDetail | null> {
  const rfq = await getRFQForBuyer({
    rfqId: input.rfqId,
    buyerId: input.principal.userId,

  });
  return rfq ? toRfqDetail(rfq as unknown as RfqDetailRow) : null;
}

export async function createRfqForBuyer(input: {
  creationKey?: string;
  request: CreateRfqRequest;
  principal: Principal;
}): Promise<RfqDetail> {
  const { request, principal } = input;

  // Check the submitted intent before resolving mutable catalogue names/sellers.
  // Catalogue names are not fingerprinted; a product rename cannot change intent.
  const replay = input.creationKey ? await findPersonalRfqCreationReplay({
    ...request, buyerId: principal.userId, creationKey: input.creationKey,
    items: request.items.map((line) => ({ ...line, nameEn: line.nameEn ?? "" })),
    requiredBy: request.requiredBy ? new Date(request.requiredBy) : undefined,
    responseDueAt: request.responseDueAt ? new Date(request.responseDueAt) : undefined,
    awardByAt: request.awardByAt ? new Date(request.awardByAt) : undefined,
  }).catch(mapCreationError) : null;
  if (replay) {
    const detail = await readRfqDetail({ rfqId: replay.id, principal });
    if (!detail) throw notFound();
    return detail;
  }

  /*
    NAMES FOR CATALOGUE LINES COME FROM THE CATALOGUE.

    `RFQItem.nameEn` is what the supplier reads as the buyer's specification.
    Taking it from the client on a line that also carries a `productId` lets the
    two disagree — a request that says "500 of [cement]" while pointing at a
    different product — and the supplier has no way to tell which one is meant.
    So a `productId` line is named by the catalogue and anything the client sent
    is ignored; a line with no `productId` is genuinely free text and the
    contract already requires it to carry its own name.
  */
  const productIds = [...new Set(request.items.flatMap((line) => (line.productId ? [line.productId] : [])))];
  const products = productIds.length === 0
    ? []
    : await db.product.findMany({
        where: { id: { in: productIds }, ...QUOTABLE_PRODUCT },
        select: { id: true, nameEn: true },
      });
  const nameById = new Map(products.map((product) => [product.id, product.nameEn]));

  const items = request.items.map((line, index) => {
    if (!line.productId) {
      // The contract's cross-field rule guarantees a name here; this narrows it
      // for the compiler rather than re-checking it.
      return { nameEn: line.nameEn!, quantity: line.quantity, notes: line.notes };
    }
    const nameEn = nameById.get(line.productId);
    if (!nameEn) {
      // Same answer the checkout quote gives a line whose product is gone: a
      // product that is not in the quotable catalogue is not found, rather than
      // an RFQ raised against something no supplier can be asked about.
      throw notFound(`The product on line ${index + 1} is not available to quote.`);
    }
    return { productId: line.productId, nameEn, quantity: line.quantity, notes: line.notes };
  });

  // The same company-neutral public choices back the browser selector and API.
  if (request.inviteSellerIds) {
    const publicSellers = await listPersonalRfqSellers();
    if (request.inviteSellerIds.some((id) => !publicSellers.some((seller) => seller.id === id))) {
      throw notFound("An invited supplier is not available in the public marketplace.");
    }
  }
  const created = await createRFQ({
    buyerId: principal.userId,
    creationKey: input.creationKey,
    // Personal provenance: membership never attaches company scope.
    inviteSellerIds: request.inviteSellerIds,
    requireSupplier: true,
    ...(request.responseDueAt ? { responseDueAt: new Date(request.responseDueAt) } : {}),
    ...(request.awardByAt ? { awardByAt: new Date(request.awardByAt) } : {}),
    currency: request.currency,
    notes: request.notes,
    ...(request.requiredBy ? { requiredBy: new Date(request.requiredBy) } : {}),
    items,
  }).catch(mapCreationError);

  // Re-read rather than project the create's return value: `createRFQ` includes
  // the items but neither the seller nor the message count, and one projection
  // path means the RFQ the app sees now is the RFQ it sees on the next open.
  const detail = await readRfqDetail({ rfqId: created.id, principal });
  if (!detail) {
    // Written a moment ago, under this buyer's id. Not reachable; a fault.
    throw new V1Error("internal", "Something went wrong. Quote the request id.");
  }
  return detail;
}

function mapCreationError(error: unknown): never {
  const message = error instanceof Error ? error.message : "";
  if (message === "Idempotency-Key was already used for a different request") throw new V1Error("conflict", message);
  // "conflict" because the mobile app shows the message; a validation_failed without field errors shows nothing.
  if (/^No supplier can receive|more than 3 suppliers/.test(message)) throw new V1Error("conflict", message);
  if (/deadline|delivery date|distinct valid suppliers|active in the public marketplace/i.test(message)) {
    throw new V1Error("validation_failed", message);
  }
  throw error;
}
