import type { Prisma, SellerStatus, UserStatus } from "@prisma/client";

/**
 * Who may trade: the one rule for listing, viewing, quoting and ordering.
 *
 * A seller trades only while the seller profile AND its owner's account both
 * stand. Suspending or deleting the owner's login takes the products off sale
 * without touching them, so reactivating it puts them back.
 *
 * Types only, no client import: route files import this by subpath so a mocked
 * "@avenick/database" cannot replace the rule in their tests.
 */
export const TRADING_SELLER_WHERE = {
  status: "ACTIVE",
  deletedAt: null,
  user: { status: "ACTIVE", deletedAt: null },
} satisfies Prisma.SellerProfileWhereInput;

/** The same rule as a relation filter on Product.seller. */
export const PUBLIC_CATALOG_SELLER: Prisma.SellerProfileRelationFilter = { is: TRADING_SELLER_WHERE };

/** What a read must load to ask isSellerTrading. */
export const TRADING_SELLER_SELECT = {
  status: true,
  deletedAt: true,
  user: { select: { status: true, deletedAt: true } },
} satisfies Prisma.SellerProfileSelect;

export function isSellerTrading(seller: {
  status: SellerStatus;
  deletedAt: Date | null;
  user: { status: UserStatus; deletedAt: Date | null };
}): boolean {
  return seller.status === "ACTIVE" && !seller.deletedAt
    && seller.user.status === "ACTIVE" && !seller.user.deletedAt;
}
