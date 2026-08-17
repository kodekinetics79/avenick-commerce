import { db } from "../index";
import { read } from "../resilient-ops";
import { Prisma, type ProductStatus, type Currency, type PricingType } from "@prisma/client";

export interface ProductListParams {
  page?: number;
  limit?: number;
  search?: string;
  categorySlug?: string;
  categoryId?: string;
  sellerId?: string;
  status?: ProductStatus;
  b2c?: boolean;
  b2b?: boolean;
  inStock?: boolean;
  minPrice?: number;
  /** Exclusive upper bound, so adjacent catalog ranges never overlap. */
  maxPrice?: number;
  sort?: "newest" | "name_asc";
  currency?: Currency;
}

export function buildCatalogPriceWhere(params: ProductListParams): Prisma.ProductPriceWhereInput {
  const { b2c, b2b, minPrice, maxPrice } = params;
  const priceType: PricingType | undefined = b2c === true ? "B2C" : b2b === true ? "B2B" : undefined;

  return {
    isActive: true,
    currency: params.currency ?? "AED",
    ...(priceType && { type: priceType }),
    // Catalog cards currently represent a one-unit purchase. MOQ-aware catalog
    // pricing is a separate product decision and must not silently use a bulk tier.
    minQty: { lte: 1 },
    AND: [
      { OR: [{ maxQty: null }, { maxQty: { gte: 1 } }] },
      {
        price: {
          ...(minPrice !== undefined && { gte: minPrice }),
          ...(maxPrice !== undefined && { lt: maxPrice }),
        },
      },
    ],
  };
}

export function buildProductListWhere(params: ProductListParams): Prisma.ProductWhereInput {
  const { search, categoryId, categorySlug, sellerId, status, b2c, b2b, minPrice, maxPrice } = params;
  const hasPriceRange = minPrice !== undefined || maxPrice !== undefined;

  return {
    deletedAt: null,
    ...(status && { status }),
    ...(categoryId && { categoryId }),
    ...(categorySlug && { category: { slug: categorySlug } }),
    ...(sellerId && { sellerId }),
    ...(b2c !== undefined && { isB2CEnabled: b2c }),
    ...(b2b !== undefined && { isB2BEnabled: b2b }),
    ...(hasPriceRange && {
      prices: {
        some: buildCatalogPriceWhere(params),
      },
    }),
    ...(search && {
      OR: [
        { nameEn: { contains: search, mode: "insensitive" } },
        { nameAr: { contains: search, mode: "insensitive" } },
        { sku: { contains: search, mode: "insensitive" } },
      ],
    }),
  };
}

/**
 * SQL counterpart to buildProductListWhere for the in-stock path. Keeping the
 * availability aggregate in PostgreSQL avoids exporting an unbounded platform-
 * wide id list merely to paginate it again in Prisma.
 */
export function buildInStockCatalogSqlWhere(params: ProductListParams): Prisma.Sql {
  const conditions: Prisma.Sql[] = [Prisma.sql`p."deletedAt" IS NULL`];
  if (params.status) conditions.push(Prisma.sql`p.status = CAST(${params.status} AS "ProductStatus")`);
  if (params.categoryId) conditions.push(Prisma.sql`p."categoryId" = ${params.categoryId}`);
  if (params.categorySlug) {
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "Category" c WHERE c.id = p."categoryId" AND c.slug = ${params.categorySlug}
    )`);
  }
  if (params.sellerId) conditions.push(Prisma.sql`p."sellerId" = ${params.sellerId}`);
  if (params.b2c !== undefined) conditions.push(Prisma.sql`p."isB2CEnabled" = ${params.b2c}`);
  if (params.b2b !== undefined) conditions.push(Prisma.sql`p."isB2BEnabled" = ${params.b2b}`);
  if (params.search) {
    const pattern = `%${params.search}%`;
    conditions.push(Prisma.sql`(
      p."nameEn" ILIKE ${pattern} OR p."nameAr" ILIKE ${pattern} OR p.sku ILIKE ${pattern}
    )`);
  }

  if (params.minPrice !== undefined || params.maxPrice !== undefined) {
    const priceConditions: Prisma.Sql[] = [
      Prisma.sql`pp."productId" = p.id`,
      Prisma.sql`pp."isActive" = true`,
      Prisma.sql`pp.currency = CAST(${params.currency ?? "AED"} AS "Currency")`,
      Prisma.sql`pp."minQty" <= 1`,
      Prisma.sql`(pp."maxQty" IS NULL OR pp."maxQty" >= 1)`,
    ];
    const priceType = params.b2c === true ? "B2C" : params.b2b === true ? "B2B" : undefined;
    if (priceType) priceConditions.push(Prisma.sql`pp.type = CAST(${priceType} AS "PricingType")`);
    if (params.minPrice !== undefined) priceConditions.push(Prisma.sql`pp.price >= ${params.minPrice}`);
    if (params.maxPrice !== undefined) priceConditions.push(Prisma.sql`pp.price < ${params.maxPrice}`);
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "ProductPrice" pp WHERE ${Prisma.join(priceConditions, " AND ")}
    )`);
  }

  // A listing is sellable when its aggregate direct + active-variant quantity
  // exceeds reservations. The correlated aggregate remains inside PostgreSQL.
  conditions.push(Prisma.sql`COALESCE((
    SELECT SUM(stock.qty - stock."reservedQty")
    FROM "InventoryStock" stock
    LEFT JOIN "ProductVariant" variant ON variant.id = stock."variantId"
    WHERE (stock."productId" = p.id AND stock."variantId" IS NULL)
       OR (variant."productId" = p.id AND variant."isActive" = true)
  ), 0) > 0`);

  return Prisma.sql`${Prisma.join(conditions, " AND ")}`;
}

export async function listProducts(params: ProductListParams) {
  const { page = 1, limit = 20, sort } = params;
  const skip = (page - 1) * limit;
  const where = buildProductListWhere(params);

  // Catalog listing is a "must stay up" read: run it through the resilience
  // layer with a short-lived, stale-on-failure cache so a DB blip degrades to
  // last-known-good results instead of a 500 on the browse/search path.
  const cacheKey = `products:list:${JSON.stringify({ page, limit, sort, inStock: params.inStock, where })}`;
  const { data } = await read(
    async () => {
      const include = {
        images: { where: { isPrimary: true }, take: 1 },
        // Return exactly the price contract used by the range predicate so
        // the card can never display a different currency/channel/tier.
        prices: {
          where: buildCatalogPriceWhere(params),
          orderBy: [{ minQty: "desc" as const }, { createdAt: "asc" as const }, { id: "asc" as const }],
          take: 1,
        },
        inventory: { where: { variantId: null }, select: { qty: true, reservedQty: true } },
        variants: {
          where: { isActive: true },
          select: { inventory: { select: { qty: true, reservedQty: true } } },
        },
        category: { select: { nameEn: true, nameAr: true, slug: true } },
        brand: { select: { nameEn: true, nameAr: true } },
        seller: { select: { businessNameEn: true, businessNameAr: true, tier: true, rating: true } },
        issues: { where: { resolvedAt: null } },
      } satisfies Prisma.ProductInclude;

      if (params.inStock) {
        const sqlWhere = buildInStockCatalogSqlWhere(params);
        const orderBy = sort === "name_asc"
          ? Prisma.sql`p."nameEn" ASC, p.id ASC`
          : Prisma.sql`p."createdAt" DESC, p.id DESC`;
        const [pageRows, countRows] = await Promise.all([
          db.$queryRaw<{ id: string }[]>`
            SELECT p.id FROM "Product" p
            WHERE ${sqlWhere}
            ORDER BY ${orderBy}
            LIMIT ${limit} OFFSET ${skip}
          `,
          db.$queryRaw<{ count: bigint }[]>`
            SELECT COUNT(*)::bigint AS count FROM "Product" p WHERE ${sqlWhere}
          `,
        ]);
        const ids = pageRows.map((row) => row.id);
        const unordered = ids.length
          ? await db.product.findMany({ where: { id: { in: ids } }, include })
          : [];
        const position = new Map(ids.map((id, index) => [id, index]));
        const products = unordered.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
        const total = Number(countRows[0]?.count ?? 0);
        return { products, total, page, limit, totalPages: Math.ceil(total / limit) };
      }

      const [products, total] = await Promise.all([
        db.product.findMany({
          where,
          skip,
          take: limit,
          orderBy: sort === "name_asc" ? { nameEn: "asc" } : { createdAt: "desc" },
          include,
        }),
        db.product.count({ where }),
      ]);
      return { products, total, page, limit, totalPages: Math.ceil(total / limit) };
    },
    { name: "products.list", cache: { key: cacheKey, ttlMs: 60_000 } },
  );

  return data;
}

export async function getProductBySlug(slug: string) {
  return db.product.findUnique({
    where: { slug, deletedAt: null },
    include: {
      images: { orderBy: { sortOrder: "asc" } },
      prices: { where: { isActive: true }, orderBy: [{ type: "asc" }, { minQty: "asc" }] },
      inventory: { include: { location: { include: { warehouse: true } } } },
      category: true,
      brand: true,
      seller: { select: { id: true, businessNameEn: true, businessNameAr: true, tier: true, rating: true, reviewCount: true, city: true, country: true } },
      compliance: { where: { status: "APPROVED" } },
      variants: { include: { prices: { where: { isActive: true } } } },
      reviews: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { user: { select: { firstName: true, lastName: true } } },
      },
    },
  });
}

export async function getSellerDashboard(sellerId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);

  const [
    todayOrderCount,
    pendingOrders,
    lowStockItems,
    issueCount,
    pendingCompliance,
    pendingPayout,
    activeListings,
    recentOrders,
    unreadMessages,
    rfqCount,
  ] = await Promise.all([
    db.orderItem.count({ where: { sellerId, order: { createdAt: { gte: today } } } }),
    db.orderItem.count({ where: { sellerId, status: "PROCESSING" } }),
    // Count low-stock items using raw SQL for cross-column comparison
    db.$queryRaw<[{ count: bigint }]>`SELECT COUNT(*)::bigint as count FROM "InventoryStock" WHERE "productId" IN (SELECT id FROM "Product" WHERE "sellerId" = ${sellerId}) AND qty <= "reorderPoint"`.then((r) => Number(r[0]?.count ?? 0)),
    db.productIssue.count({ where: { product: { sellerId }, resolvedAt: null } }),
    db.sellerDocument.count({ where: { sellerId, status: "PENDING_REVIEW" } }),
    db.sellerPayout.aggregate({ where: { sellerId, status: "PENDING" }, _sum: { amount: true } }),
    db.product.count({ where: { sellerId, status: "ACTIVE", deletedAt: null } }),
    db.order.findMany({
      where: { items: { some: { sellerId } } },
      take: 10,
      orderBy: { createdAt: "desc" },
      select: { id: true, orderNumber: true, status: true, total: true, currency: true, createdAt: true, type: true },
    }),
    db.message.count({ where: { thread: { sellerId }, isRead: false, senderType: "BUYER" } }),
    db.rFQRequest.count({ where: { sellerId, status: { in: ["SUBMITTED", "UNDER_REVIEW"] } } }),
  ]);

  const monthRevenue = await db.orderItem.aggregate({
    where: { sellerId, order: { createdAt: { gte: monthStart }, paymentStatus: "PAID" } },
    _sum: { total: true },
  });

  return {
    todayOrderCount,
    pendingOrders,
    lowStockItems,
    issueCount,
    pendingCompliance,
    pendingPayoutAmount: pendingPayout._sum.amount ?? 0,
    activeListings,
    monthRevenue: monthRevenue._sum.total ?? 0,
    recentOrders,
    unreadMessages,
    rfqCount,
  };
}
