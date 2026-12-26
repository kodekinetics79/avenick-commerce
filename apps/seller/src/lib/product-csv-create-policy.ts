import type { ProductStatus } from "@avenick/database";

/**
 * A CSV can route a new listing into the seller's own draft or the review
 * queue. It cannot perform either approval transition that belongs to a
 * person or the platform.
 */
export function csvCreateStatus(requested: string | undefined): Extract<ProductStatus, "DRAFT" | "PENDING_REVIEW"> {
  const value = requested?.trim().toUpperCase();
  if (!value || value === "DRAFT") return "DRAFT";
  if (value === "PENDING_REVIEW" || value === "SUBMIT_FOR_REVIEW") return "PENDING_REVIEW";
  throw new Error('new listings can only be DRAFT, PENDING_REVIEW or SUBMIT_FOR_REVIEW; activation requires administrator review');
}

/** Missing channel cells use the product form's safe default rather than a truthy string. */
export function importBooleanCell(value: string | undefined, fallback: boolean): boolean {
  const cell = value?.trim().toLowerCase();
  if (!cell) return fallback;
  if (cell === "true") return true;
  if (cell === "false") return false;
  throw new Error("channel cells must be true or false");
}
