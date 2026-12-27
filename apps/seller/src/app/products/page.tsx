import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireSellerAnyPermission } from "@/lib/auth";
import { slugify } from "@avenick/utils";
import { db } from "@avenick/database";
import { SellerLayout } from "@/components/layout/seller-layout";
import { Plus } from "lucide-react";
import { Button, Dateline, Eyebrow, PageHeader, Surface } from "@avenick/ui";
import { AiAssist } from "@/components/ai-assist";
import { ProductsTable, type ProductRow } from "@/components/products-table";
import { portalUrl } from "@avenick/utils/portal-config";

export async function generateMetadata() {
  const t = await getTranslations("sellerCatalog");
  return { title: t("list.title") };
}

export default async function ProductsPage(props: {
  searchParams?: Promise<{ submitted?: string }>;
}) {
  const searchParams = await props.searchParams;
  const t = await getTranslations("sellerCatalog");
  const { seller, membership } = await requireSellerAnyPermission([
    "catalog.view",
    "catalog.manage",
  ]);
  const permissions = membership.permissions ?? [];
  // Catalogue editors may reach the existing edit flow even when pricing is
  // deliberately withheld; the form and server actions already gate price
  // fields independently. Requiring both permissions here made valid catalog
  // staff read-only and blocked new assortment from reaching review.
  const canManage = permissions.includes("*") || permissions.includes("catalog.manage");

  const products = await db.product.findMany({
    where: { sellerId: seller.id, deletedAt: null },
    orderBy: { updatedAt: "desc" },
    include: {
      images: { where: { isPrimary: true }, take: 1 },
      prices: { where: { isActive: true }, orderBy: [{ type: "asc" }, { currency: "asc" }, { minQty: "asc" }] },
      inventory: { select: { qty: true, reservedQty: true, variantId: true } },
      category: { select: { nameEn: true, slug: true } },
      brand: { select: { nameEn: true, slug: true } },
      issues: { where: { resolvedAt: null } },
    },
  });

  const rows: ProductRow[] = products.map((p) => {
    const stock = p.inventory[0];
    const price = p.prices[0];
    // A single CSV cell cannot represent differing channel prices, currencies,
    // variants or tiers. Leave it blank so an unchanged export cannot erase them.
    const enabledPrices = p.prices.filter((row) => row.type === "B2B" ? p.isB2BEnabled : p.isB2CEnabled);
    const csvPrice = enabledPrices[0];
    const canExportPrice = csvPrice && enabledPrices.length === Number(p.isB2BEnabled) + Number(p.isB2CEnabled)
      && new Set(enabledPrices.map((row) => row.type)).size === enabledPrices.length
      && enabledPrices.every((row) => row.variantId === null && row.minQty === p.moq && row.maxQty === null
        && row.currency === csvPrice.currency && row.price.equals(csvPrice.price));
    return {
      id: p.id,
      nameEn: p.nameEn,
      nameAr: p.nameAr,
      sku: p.sku,
      status: p.status,
      listingHealth: p.listingHealth,
      available: stock ? stock.qty - stock.reservedQty : 0,
      onHand: p.inventory.length === 1 && stock!.variantId === null ? stock!.qty : null,
      price: price ? Number(price.price) : null,
      currency: price?.currency ?? null,
      csvPrice: canExportPrice ? Number(csvPrice.price) : null,
      csvCurrency: canExportPrice ? csvPrice.currency : null,
      issueCount: p.issues.length,
      imageUrl: p.images[0]?.url ?? null,
      descriptionEn: p.descriptionEn,
      descriptionAr: p.descriptionAr,
      categorySlug: p.category.slug || slugify(p.category.nameEn),
      categoryLabel: p.category.nameEn,
      brandSlug: p.brand?.slug ?? null,
      brandLabel: p.brand?.nameEn ?? null,
      origin: p.origin,
      isB2CEnabled: p.isB2CEnabled,
      isB2BEnabled: p.isB2BEnabled,
      moq: p.moq,
      stockRecorded: p.inventory.length > 0,
    };
  });

  return (
    <SellerLayout
      sellerName={seller.businessNameEn}
      tier={seller.tier}
      issueCount={products.flatMap((p) => p.issues).length}
      permissions={membership.permissions}
    >
      <div className="space-y-4">
        <PageHeader
          eyebrow={t("list.eyebrow")}
          title={t("list.title")}
          linkComponent={Link}
          // LAW E. The figures in this table are one price row and one stock row
          // per listing, which is not the same thing as the whole commercial
          // record — saying so is what makes the rest of it credible. The whole
          // disclosure travels into `list.dateline`, in both languages.
          dateline={t("list.dateline")}
          actions={
            <>
              {canManage && <AiAssist kind="listing" label={t("list.aiListingCopy")} />}
              {canManage && (
                <Button variant="primary" size="sm" asChild>
                  <Link href="/products/new">
                    <Plus className="h-4 w-4" aria-hidden="true" /> {t("list.addProduct")}
                  </Link>
                </Button>
              )}
            </>
          }
        />

        {searchParams?.submitted && (
          // Recessed and toned: this is context about what just happened, not an
          // object to act on.
          <Surface rung={1} tone="success" role="status" className="p-4">
            <Eyebrow className="mb-1">{t("submitted.eyebrow")}</Eyebrow>
            <p className="u-body text-ink-1">
              {/* Two whole sentences rather than one with a swapped verb phrase:
                  the clause that changes does not survive being spliced. */}
              {searchParams.submitted === "updated"
                ? t("submitted.changes")
                : t("submitted.listing")}
            </p>
            <Dateline className="mt-1">{t("submitted.dateline")}</Dateline>
          </Surface>
        )}

        <ProductsTable rows={rows} canManage={canManage} />
      </div>
    </SellerLayout>
  );
}
