import type { ProductStatus } from "@avenick/database";

/**
 * The product fields whose value is represented to buyers and therefore must
 * be reviewed again when an already-approved listing changes. Prices and
 * on-hand inventory are deliberately not in this snapshot: the marketplace
 * policy permits those operational values to change without withdrawing the
 * approved listing.
 */
export type ModeratedListingSnapshot = {
  sku: string;
  nameEn: string;
  nameAr: string;
  descriptionEn: string | null;
  descriptionAr: string | null;
  categoryId: string;
  brandId: string | null;
  origin: string | null;
  isB2CEnabled: boolean;
  isB2BEnabled: boolean;
  moq: number;
  tags: string[];
  images: Array<{ id?: string | null; url: string; altEn: string | null }>;
};

export type MaterialListingField =
  | "SKU"
  | "NAME_EN"
  | "NAME_AR"
  | "DESCRIPTION_EN"
  | "DESCRIPTION_AR"
  | "CATEGORY"
  | "BRAND"
  | "ORIGIN"
  | "B2C_CHANNEL"
  | "B2B_CHANNEL"
  | "MOQ"
  | "TAGS"
  | "IMAGES";

export type SellerProductEditField = MaterialListingField | "PRICE" | "INVENTORY";

const MATERIAL_FIELDS = new Set<SellerProductEditField>([
  "SKU",
  "NAME_EN",
  "NAME_AR",
  "DESCRIPTION_EN",
  "DESCRIPTION_AR",
  "CATEGORY",
  "BRAND",
  "ORIGIN",
  "B2C_CHANNEL",
  "B2B_CHANNEL",
  "MOQ",
  "TAGS",
  "IMAGES",
]);

function nullableText(value: string | null): string | null {
  return value && value.length > 0 ? value : null;
}

function sameTags(left: string[], right: string[]): boolean {
  return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}

function sameImages(left: ModeratedListingSnapshot["images"], right: ModeratedListingSnapshot["images"]): boolean {
  if (left.length !== right.length) return false;
  return left.every((image, index) => {
    const candidate = right[index];
    return candidate !== undefined
      && (image.id ?? null) === (candidate.id ?? null)
      && image.url === candidate.url
      && nullableText(image.altEn) === nullableText(candidate.altEn);
  });
}

/** Return the buyer-visible fields that differ, without treating tag order as content. */
export function materialListingChanges(
  before: ModeratedListingSnapshot,
  after: ModeratedListingSnapshot,
): MaterialListingField[] {
  const changes: MaterialListingField[] = [];
  if (before.sku !== after.sku) changes.push("SKU");
  if (before.nameEn !== after.nameEn) changes.push("NAME_EN");
  if (before.nameAr !== after.nameAr) changes.push("NAME_AR");
  if (nullableText(before.descriptionEn) !== nullableText(after.descriptionEn)) changes.push("DESCRIPTION_EN");
  if (nullableText(before.descriptionAr) !== nullableText(after.descriptionAr)) changes.push("DESCRIPTION_AR");
  if (before.categoryId !== after.categoryId) changes.push("CATEGORY");
  if (before.brandId !== after.brandId) changes.push("BRAND");
  if (before.origin !== after.origin) changes.push("ORIGIN");
  if (before.isB2CEnabled !== after.isB2CEnabled) changes.push("B2C_CHANNEL");
  if (before.isB2BEnabled !== after.isB2BEnabled) changes.push("B2B_CHANNEL");
  if (before.moq !== after.moq) changes.push("MOQ");
  if (!sameTags(before.tags, after.tags)) changes.push("TAGS");
  if (!sameImages(before.images, after.images)) changes.push("IMAGES");
  return changes;
}

/**
 * Approved content cannot remain live after a material seller edit. An
 * approved-but-paused listing is included because otherwise pause → edit →
 * resume would bypass the same review gate. Platform suspension/suppression is
 * never erased by a seller save, but a material edit under it does withdraw the
 * approval (`approvalWithdrawn`: clear publishedAt), so lifting the takedown
 * cannot put unreviewed content live.
 */
export function statusAfterSellerEdit(
  current: { status: ProductStatus; publishedAt: Date | null },
  changedFields: SellerProductEditField[],
): { status: ProductStatus; reviewRequired: boolean; approvalWithdrawn: boolean } {
  const materialChange = changedFields.some((field) => MATERIAL_FIELDS.has(field));
  const approvedSellerControlledStatus = current.status === "ACTIVE"
    || (current.status === "INACTIVE" && current.publishedAt !== null);
  if (materialChange && approvedSellerControlledStatus) {
    return { status: "PENDING_REVIEW", reviewRequired: true, approvalWithdrawn: true };
  }
  const takenDown = current.status === "SUPPRESSED" || current.status === "SUSPENDED";
  return { status: current.status, reviewRequired: false, approvalWithdrawn: materialChange && takenDown };
}
