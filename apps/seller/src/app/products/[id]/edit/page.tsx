import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AlertTriangle } from "lucide-react";
import { db } from "@avenick/database";
import { Dateline, Eyebrow, PageHeader, StatusPill, Surface } from "@avenick/ui";
import { RECORD_ID } from "@avenick/utils";
import { browserDirectUploadsEnabled } from "@avenick/utils/browser-upload-policy";
import { requireSellerPermission } from "@/lib/auth";
import { sellerHasPermission } from "@/lib/seller-permissions";
import { SellerLayout } from "@/components/layout/seller-layout";
import { ArchiveListing } from "@/components/products/archive-listing";
import { ProductDocumentsPanel } from "@/components/products/product-documents-panel";
import {
  ProductForm,
  type ProductFormOption,
  type ProductFormValues,
} from "@/components/products/product-form";
import { productFormSnapshotKey } from "@/components/products/product-form-state";
import { loadStatutoryVatTable } from "@/app/products/actions";
// One status vocabulary for the whole catalog surface: the list and this page
// used to carry separate maps, which is how the same state got two names and
// two colours. The map is typed against the enum, so a new status still fails
// the build instead of rendering raw.
import { statusMeta } from "@/components/products/status-meta";

// The tab title is read by a person too, so it comes from the catalog rather
// than a literal — which means it has to be resolved per request.
export async function generateMetadata() {
  const t = await getTranslations("sellerCatalog");
  return { title: t("edit.metaTitle") };
}

// Everything on this page is one seller's own row, read at request time.
export const dynamic = "force-dynamic";

type CategoryRow = { id: string; nameEn: string; parentId: string | null; isActive: boolean };

/**
 * Every ACTIVE category is offered, not just leaves — see the same helper in
 * products/new/page.tsx for the full reasoning. In short: the write path checks
 * only isActive, existing products sit at every depth of the tree, and
 * storefront browsing resolves whole subtrees, so a leaf-only picker would
 * refuse categories the server accepts and hide the one this product has.
 */
function categoryOptions(rows: readonly CategoryRow[]): ProductFormOption[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const labelFor = (row: CategoryRow, depth: number): string => {
    const parent = row.parentId ? byId.get(row.parentId) : undefined;
    // parentId has no cycle constraint; the depth guard turns a corrupt cycle
    // into a truncated label instead of a hang.
    if (!parent || depth >= 8) return row.nameEn;
    return `${labelFor(parent, depth + 1)} › ${row.nameEn}`;
  };
  return rows
    .filter((row) => row.isActive)
    .map((row) => ({ value: row.id, label: labelFor(row, 0) }))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
}

export default async function EditProductPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const t = await getTranslations("sellerCatalog");
  const { seller, membership, userRole } = await requireSellerPermission("catalog.manage");

  if (!RECORD_ID.test(params.id)) notFound();

  // Scoped by the session's sellerId, so an id belonging to another seller
  // resolves to nothing — the response is identical to an id that never
  // existed, and never confirms that the row is real.
  const product = await db.product.findFirst({
    where: { id: params.id, sellerId: seller.id, deletedAt: null },
    include: {
      images: { orderBy: { sortOrder: "asc" } },
      // Product-level rows only, exactly the set updateProduct manages. Variant
      // prices and stock are a different identity this form does not touch, and
      // a deactivated price is history, not something to re-offer for editing.
      prices: {
        where: { variantId: null, isActive: true },
        orderBy: [{ type: "asc" }, { currency: "asc" }, { createdAt: "asc" }],
      },
      inventory: { where: { variantId: null }, select: { qty: true, reservedQty: true } },
      category: { select: { nameEn: true, isActive: true } },
      brand: { select: { nameEn: true, isActive: true } },
      compliance: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          type: true,
          fileName: true,
          status: true,
          issuingBody: true,
          certificateNo: true,
          validFrom: true,
          validUntil: true,
          countries: true,
          rejectionReason: true,
          createdAt: true,
        },
      },
    },
  });
  if (!product) notFound();

  const [categories, brands, vatTable] = await Promise.all([
    db.category.findMany({ select: { id: true, nameEn: true, parentId: true, isActive: true } }),
    db.brand.findMany({
      where: { isActive: true },
      select: { id: true, nameEn: true },
      orderBy: { nameEn: "asc" },
    }),
    loadStatutoryVatTable(),
  ]);

  // Flags decide only which sections render; updateProduct re-derives the
  // capabilities the payload needs and refuses a save it is not entitled to.
  const permissionContext = { user: { role: userRole }, membership };
  const canManagePricing = sellerHasPermission(permissionContext, "pricing.manage");
  const canManageInventory = sellerHasPermission(permissionContext, "inventory.manage");

  // Stock is only settable from one field when it lives in exactly one place.
  // With several rows the form has no way to say which one changes, so it
  // refuses — the same refusal updateProduct makes. There is no seller-portal
  // control that adjusts per-location stock yet, and the form says so.
  const stockIsSplit = product.inventory.length > 1;
  const reservedQty = product.inventory.reduce((sum, row) => sum + row.reservedQty, 0);
  const singleStock = product.inventory.length === 1 ? product.inventory[0] : null;

  const initial: ProductFormValues = {
    sku: product.sku,
    nameEn: product.nameEn,
    // nameAr is NOT NULL in the schema but may be the empty string; it is
    // passed through as stored, never back-filled from nameEn.
    nameAr: product.nameAr,
    descriptionEn: product.descriptionEn ?? "",
    descriptionAr: product.descriptionAr ?? "",
    categoryId: product.categoryId,
    brandId: product.brandId ?? "",
    origin: product.origin ?? "",
    isB2CEnabled: product.isB2CEnabled,
    isB2BEnabled: product.isB2BEnabled,
    moq: String(product.moq),
    tags: product.tags.join(", "),
    // The on-hand figure as stored, so the seller edits the real number. Blank
    // when there is no stock row yet or stock is split across locations.
    stockQty: singleStock ? String(singleStock.qty) : "",
    images: product.images.map((image) => ({ id: image.id, url: image.url, altEn: image.altEn })),
    prices: product.prices.map((row) => ({
      // The row id is what updateProduct matches on, so a product with several
      // quantity tiers in one channel round-trips tier by tier.
      id: row.id,
      type: row.type,
      currency: row.currency,
      // Decimal → string, never through a JS number: the column is exact and
      // the form hands the string straight back to Prisma.Decimal on save.
      price: row.price.toString(),
      minQty: String(row.minQty),
      maxQty: row.maxQty === null ? "" : String(row.maxQty),
      // The rate actually on the row. The form compares it with the statutory
      // rate and warns when they disagree, because checkout will refuse the
      // order until saving corrects it.
      storedVatRate: row.vatRate.toString(),
    })),
  };

  // A category or brand deactivated after this product was created is not in
  // the picker (the server refuses it on save), so say why the field looks
  // empty rather than leaving the seller to guess.
  const staleReferences = [
    product.category.isActive ? null : t("edit.stale.category", { name: product.category.nameEn }),
    product.brand && !product.brand.isActive
      ? t("edit.stale.brand", { name: product.brand.nameEn })
      : null,
  ].filter((notice): notice is string => notice !== null);

  const status = statusMeta(product.status);

  return (
    <SellerLayout
      sellerName={seller.businessNameEn}
      tier={seller.tier}
      permissions={membership.permissions}
    >
      <div className="space-y-4">
        <PageHeader
          eyebrow={t("edit.eyebrow")}
          title={t("edit.title")}
          linkComponent={Link}
          breadcrumbs={[
            { label: t("breadcrumb.products"), href: "/products" },
            { label: product.nameEn },
          ]}
          // The record being edited, cited rather than repeated as a subtitle.
          dateline={`${product.sku} · ${product.nameEn}`}
          actions={
            <>
              {/* statusMeta hands back a key, not a word; an unlabelled status
                  still shows its raw state rather than disappearing. */}
              <StatusPill tone={status.tone}>
                {status.labelKey ? t(status.labelKey) : status.fallbackLabel}
              </StatusPill>
              {product.isPubliclyDiscoverable && (
                <StatusPill tone="accent">{t("edit.onPublicStorefront")}</StatusPill>
              )}
            </>
          }
        />

        {staleReferences.length > 0 && (
          // Recessed and toned: this is context about why a field looks empty,
          // not an object to act on.
          <Surface rung={1} tone="warning" className="flex items-start gap-3 p-4">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-warning-ink"
              aria-hidden="true"
            />
            <div>
              <Eyebrow className="mb-1">{t("edit.stale.eyebrow")}</Eyebrow>
              <ul className="u-ui max-w-prose space-y-1 text-ink-1">
                {staleReferences.map((notice) => (
                  <li key={notice}>{notice}</li>
                ))}
              </ul>
            </div>
          </Surface>
        )}

        {stockIsSplit && (
          <Dateline>
            {/* One whole sentence per case rather than clauses spliced together:
                the reserved-units aside sits in a different place in Arabic, and
                the link has to travel inside the sentence with it. */}
            {t.rich(reservedQty > 0 ? "edit.splitStock.withReserved" : "edit.splitStock.plain", {
              count: product.inventory.length,
              n: String(product.inventory.length),
              reserved: String(reservedQty),
              link: (chunks) => (
                <Link
                  href="/inventory"
                  className="u-focus rounded-nested text-primary-ink hover:underline"
                >
                  {chunks}
                </Link>
              ),
            })}
          </Dateline>
        )}

        <ProductForm
          // A new server snapshot remounts the whole draft. Keeping the old
          // fields beside a fresh version token is the stale-write bug this
          // key prevents; uploads and document changes can refresh this page.
          key={productFormSnapshotKey(product.updatedAt.toISOString(), singleStock ? String(singleStock.qty) : null)}
          mode="edit"
          productId={product.id}
          updatedAtAsLoaded={product.updatedAt.toISOString()}
          initial={initial}
          categories={categoryOptions(categories)}
          brands={brands.map(
            (brand): ProductFormOption => ({ value: brand.id, label: brand.nameEn }),
          )}
          vatTable={vatTable}
          canManagePricing={canManagePricing}
          canManageInventory={canManageInventory}
          uploadsEnabled={browserDirectUploadsEnabled()}
          currentStatus={product.status}
          reservedQty={reservedQty}
          stockIsSplit={stockIsSplit}
        />

        <ProductDocumentsPanel
          productId={product.id}
          uploadsEnabled={browserDirectUploadsEnabled()}
          documents={product.compliance.map((document) => ({
            ...document,
            validFrom: document.validFrom?.toISOString() ?? null,
            validUntil: document.validUntil?.toISOString() ?? null,
            createdAt: document.createdAt.toISOString(),
          }))}
        />

        {/* Product.deletedAt was read by every catalogue query and written by
            nothing, so a listing could be created and edited but never taken
            down. The control lives below the form, not in its commit bar: the
            bar carries the one primary action, and a destructive action next to
            Save is a misclick waiting to happen. */}
        <ArchiveListing productId={product.id} productName={product.nameEn} />
      </div>
    </SellerLayout>
  );
}
