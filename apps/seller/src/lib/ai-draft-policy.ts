const DRAFT_PERMISSION = {
  listing: "catalog.manage",
  rfq: "quotes.submit",
} as const;

export type SellerDraftKind = keyof typeof DRAFT_PERMISSION;

/** AI assistance never grants authority the underlying seller workflow lacks. */
export function draftPermissionForKind(kind: SellerDraftKind) {
  return DRAFT_PERMISSION[kind];
}
