import {
  PrismaClient,
  UserRole,
  UserStatus,
  Language,
  Country,
  Currency,
  Industry,
  CompanySize,
  CompanyStatus,
  SellerType,
  SellerTier,
  SellerStatus,
  DocumentType,
  DocumentStatus,
  ProductStatus,
  PricingType,
  OrderType,
  OrderStatus,
  POStatus,
  PaymentMethod,
  PaymentStatus,
  FulfillmentType,
  WarehouseType,
  RFQStatus,
  MessageSenderType,
  PayoutStatus,
  AuditAction,
} from "@prisma/client";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";

const prisma = new PrismaClient();

const HASH = (pw: string) => bcrypt.hash(pw, 12);

/**
 * Seed account password.
 *
 * Never hardcoded: a committed credential ends up in the repository, in build
 * output, in documentation and — as this project found at Gate 1 — rendered on
 * public login pages. Supply SEED_PASSWORD for a reproducible local login;
 * otherwise a fresh random password is generated per run and printed once when
 * the seed finishes.
 */
const SEED_PASSWORD_WAS_GENERATED = !process.env.SEED_PASSWORD?.trim();

// Generating a password is a convenience for a developer seeding locally. In CI
// it is a trap: the browser suite signs the seeded personas in with
// E2E_SEED_PASSWORD, so a generated one guarantees every login fails, and the
// only symptom is "Invalid email or password" on a screenshot. That is exactly
// what happened — turbo runs tasks in a sanitized environment and SEED_PASSWORD
// was not declared, so it never reached this process. Refuse instead of
// diverging silently.
if (SEED_PASSWORD_WAS_GENERATED && process.env.CI === "true") {
  console.error(
    "SEED_PASSWORD is not set and this is CI.\n" +
      "The browser suite types E2E_SEED_PASSWORD, so a generated password makes every\n" +
      "seeded login fail. Set SEED_PASSWORD, and make sure turbo passes it through:\n" +
      "turbo.json -> tasks -> db:seed -> env must list SEED_PASSWORD.",
  );
  process.exit(1);
}

const SEED_PASSWORD =
  process.env.SEED_PASSWORD?.trim() || randomBytes(18).toString("base64url");

/**
 * The seed performs an unconditional cascade of deleteMany() across ~40 tables.
 * That is safe for a dev/pilot database and catastrophic against production.
 * Refuse to run in production unless the operator explicitly opts in, and never
 * run against a host that looks like the managed production database. This is a
 * code guard, not a convention — one stale DATABASE_URL should not be able to
 * wipe live pilot data.
 */
function assertDestructiveSeedAllowed() {
  const override = process.env.ALLOW_DESTRUCTIVE_SEED === "1";
  const dbUrl = process.env.DATABASE_URL ?? "";
  const directUrl = process.env.DIRECT_URL ?? "";
  const targets = `${dbUrl} ${directUrl}`.toLowerCase();

  // Production Neon hosts end in neon.tech and are pooled/direct managed URLs.
  // Local/dev is localhost or a docker service name; CI uses a throwaway host.
  const looksLikeProd =
    targets.includes("neon.tech") &&
    !targets.includes("localhost") &&
    !targets.includes("127.0.0.1");

  if ((process.env.NODE_ENV === "production" || looksLikeProd) && !override) {
    console.error(
      "\n✋ Refusing to run the destructive seed.\n" +
        "   DATABASE_URL points at what looks like a production database\n" +
        `   (NODE_ENV=${process.env.NODE_ENV ?? "unset"}).\n` +
        "   This seed deletes ALL transactional data across ~40 tables.\n\n" +
        "   If you are ABSOLUTELY sure this is the dedicated pilot/dev database,\n" +
        "   re-run with ALLOW_DESTRUCTIVE_SEED=1 set.\n",
    );
    process.exit(1);
  }
}

async function main() {
  assertDestructiveSeedAllowed();
  console.log("🌱 Seeding Avenick...");

  // Clear existing transactional and dynamic data to ensure idempotence
  await prisma.auditLog.deleteMany({});
  await prisma.customerActivity.deleteMany({});
  await prisma.sellerCustomer.deleteMany({});
  
  await prisma.message.deleteMany({});
  await prisma.messageThread.deleteMany({});

  await prisma.sellerPayoutItem.deleteMany({});
  await prisma.sellerPayout.deleteMany({});
  await prisma.commission.deleteMany({});
  await prisma.refund.deleteMany({});
  await prisma.taxInvoice.deleteMany({});
  await prisma.shipmentEvent.deleteMany({});
  await prisma.shipment.deleteMany({});
  await prisma.returnRequest.deleteMany({});
  
  await prisma.payment.deleteMany({});
  await prisma.orderStatusHistory.deleteMany({});
  await prisma.orderItem.deleteMany({});
  await prisma.order.deleteMany({});

  // Quote-sourced purchase orders, accepted quotes and supersession pointers
  // are immutable under normal commerce writes. This deliberately destructive
  // local/pilot reset unwinds them inside one atomic transaction, temporarily
  // disabling the USER triggers on the four commerce tables that protect those transitions.
  // ALTER TABLE is transactional in PostgreSQL, so any failure restores every
  // trigger automatically rather than leaving the database unguarded.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('ALTER TABLE "PurchaseOrderItem" DISABLE TRIGGER USER');
    await tx.$executeRawUnsafe('ALTER TABLE "RFQRequest" DISABLE TRIGGER USER');
    await tx.$executeRawUnsafe('ALTER TABLE "RFQQuote" DISABLE TRIGGER USER');
    await tx.$executeRawUnsafe('ALTER TABLE "RFQQuoteItem" DISABLE TRIGGER USER');

    await tx.purchaseOrder.deleteMany({});
    await tx.rFQRequest.updateMany({ data: { acceptedQuoteId: null } });
    await tx.rFQQuoteItem.deleteMany({});
    await tx.rFQQuote.deleteMany({});
    await tx.rFQSupplierInvitation.deleteMany({});
    await tx.rFQItem.deleteMany({});
    await tx.rFQRequest.deleteMany({});

    await tx.$executeRawUnsafe('ALTER TABLE "RFQQuoteItem" ENABLE TRIGGER USER');
    await tx.$executeRawUnsafe('ALTER TABLE "RFQQuote" ENABLE TRIGGER USER');
    await tx.$executeRawUnsafe('ALTER TABLE "RFQRequest" ENABLE TRIGGER USER');
    await tx.$executeRawUnsafe('ALTER TABLE "PurchaseOrderItem" ENABLE TRIGGER USER');
  });
  await prisma.approvalPolicy.deleteMany({});
  
  await prisma.supportTicket.deleteMany({});
  
  await prisma.listingHealthSnapshot.deleteMany({});
  await prisma.productIssue.deleteMany({});
  await prisma.productReview.deleteMany({});
  
  await prisma.inventoryMovement.deleteMany({});
  await prisma.inventoryStock.deleteMany({});
  
  await prisma.cartItem.deleteMany({});
  await prisma.cart.deleteMany({});
  
  await prisma.requisitionListItem.deleteMany({});
  await prisma.requisitionList.deleteMany({});
  
  await prisma.productPrice.deleteMany({});
  await prisma.productImage.deleteMany({});
  await prisma.productVariant.deleteMany({});
  await prisma.productComplianceDocument.deleteMany({});
  
  // We delete all products to ensure stock and other child relations are recreated cleanly
  await prisma.product.deleteMany({});

  // ── ADMIN ────────────────────────────────────────────────────────────────────
  const adminUser = await prisma.user.upsert({
    where: { email: "admin@avenick.test" },
    update: {
      // Re-seeding must reset the credential, not preserve it. With
      // `update: {}` an account that already existed kept its previous
      // password while the browser suite typed the new SEED_PASSWORD,
      // which surfaces only as "Invalid email or password" on a
      // screenshot fifteen minutes later.
      passwordHash: await HASH(SEED_PASSWORD),
      status: UserStatus.ACTIVE,
    },
    create: {
      email: "admin@avenick.test",
      passwordHash: await HASH(SEED_PASSWORD),
      firstName: "Platform",
      lastName: "Admin",
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      language: Language.EN,
      adminProfile: { create: {} },
    },
  });
  console.log(`✅ Admin: ${adminUser.email}`);

  // ── SELLER USER ────────────────────────────────────────────────────────────
  const sellerUser = await prisma.user.upsert({
    where: { email: "seller@avenick.test" },
    update: {
      // Re-seeding must reset the credential, not preserve it. With
      // `update: {}` an account that already existed kept its previous
      // password while the browser suite typed the new SEED_PASSWORD,
      // which surfaces only as "Invalid email or password" on a
      // screenshot fifteen minutes later.
      passwordHash: await HASH(SEED_PASSWORD),
      status: UserStatus.ACTIVE,
    },
    create: {
      email: "seller@avenick.test",
      passwordHash: await HASH(SEED_PASSWORD),
      firstName: "Mohammed",
      lastName: "Al-Rashidi",
      firstNameAr: "محمد",
      lastNameAr: "الرشيدي",
      role: UserRole.SELLER_OWNER,
      status: UserStatus.ACTIVE,
      language: Language.AR,
    },
  });

  // ── SELLER PROFILE ─────────────────────────────────────────────────────────
  const seller = await prisma.sellerProfile.upsert({
    where: { userId: sellerUser.id },
    update: {},
    create: {
      userId: sellerUser.id,
      businessNameEn: "Gulf Industrial Supplies LLC",
      businessNameAr: "شركة الخليج للمستلزمات الصناعية",
      crNumber: "AE-CR-2022-88112",
      vatNumber: "AE-VAT-100123456",
      type: SellerType.DISTRIBUTOR,
      country: Country.AE,
      city: "Dubai",
      description: "Leading distributor of industrial supplies, safety equipment, and office materials across the GCC.",
      descriptionAr: "موزع رائد للمستلزمات الصناعية ومعدات السلامة والمواد المكتبية في منطقة الخليج.",
      tier: SellerTier.VERIFIED,
      status: SellerStatus.ACTIVE,
      commissionRate: 5.0,
      // rating, reviewCount and accountHealth are deliberately absent. Nothing in
      // the application writes them: the seller and admin surfaces aggregate
      // ProductReview or derive a performance score on read, and the storefront
      // (customer products/[slug]) reads the column and shows no star when it is
      // null. A literal here would have been a rating no review backs, shown to
      // buyers as if it were one, so the schema defaults stand.
      documents: {
        create: [
          {
            type: DocumentType.TRADE_LICENSE,
            fileUrl: "https://placehold.co/400x600?text=Trade+License",
            fileName: "trade-license.pdf",
            status: DocumentStatus.APPROVED,
            expiryDate: new Date("2026-12-31"),
          },
          {
            type: DocumentType.VAT_CERTIFICATE,
            fileUrl: "https://placehold.co/400x600?text=VAT+Certificate",
            fileName: "vat-certificate.pdf",
            status: DocumentStatus.APPROVED,
          },
          {
            type: DocumentType.ISO_CERTIFICATE,
            fileUrl: "https://placehold.co/400x600?text=ISO+Certificate",
            fileName: "iso-9001.pdf",
            status: DocumentStatus.PENDING_REVIEW,
            expiryDate: new Date("2025-06-30"),
          },
        ],
      },
    },
  });
  console.log(`✅ Seller: ${sellerUser.email}`);

  // ── MARKETPLACE CERTIFICATION IDENTITIES ─────────────────────────────────
  // Stable local accounts used by browser/manual certification. Seller A is
  // the primary seeded seller above; its staff roles intentionally cannot see
  // finance, documents, RFQs, returns, settings, or other capability domains.
  const fulfillmentStaff = await prisma.user.upsert({
    where: { email: "seller-a-fulfillment@avenick.test" },
    update: { role: UserRole.SELLER_STAFF, status: UserStatus.ACTIVE, deletedAt: null, passwordHash: await HASH(SEED_PASSWORD) },
    create: {
      email: "seller-a-fulfillment@avenick.test", passwordHash: await HASH(SEED_PASSWORD),
      firstName: "Seller A", lastName: "Fulfillment", role: UserRole.SELLER_STAFF,
      status: UserStatus.ACTIVE, language: Language.EN,
    },
  });
  const catalogStaff = await prisma.user.upsert({
    where: { email: "seller-a-catalog@avenick.test" },
    update: { role: UserRole.SELLER_STAFF, status: UserStatus.ACTIVE, deletedAt: null, passwordHash: await HASH(SEED_PASSWORD) },
    create: {
      email: "seller-a-catalog@avenick.test", passwordHash: await HASH(SEED_PASSWORD),
      firstName: "Seller A", lastName: "Catalog", role: UserRole.SELLER_STAFF,
      status: UserStatus.ACTIVE, language: Language.EN,
    },
  });
  await prisma.sellerMembership.upsert({
    where: { userId: fulfillmentStaff.id },
    update: { sellerId: seller.id, title: "Fulfillment specialist", permissions: ["orders.view", "orders.fulfill"], isActive: true },
    create: { userId: fulfillmentStaff.id, sellerId: seller.id, title: "Fulfillment specialist", permissions: ["orders.view", "orders.fulfill"], isActive: true },
  });
  await prisma.sellerMembership.upsert({
    where: { userId: catalogStaff.id },
    update: { sellerId: seller.id, title: "Catalog specialist", permissions: ["catalog.view", "catalog.manage"], isActive: true },
    create: { userId: catalogStaff.id, sellerId: seller.id, title: "Catalog specialist", permissions: ["catalog.view", "catalog.manage"], isActive: true },
  });

  const sellerBUser = await prisma.user.upsert({
    where: { email: "seller-b-owner@avenick.test" },
    update: { role: UserRole.SELLER_OWNER, status: UserStatus.ACTIVE, deletedAt: null, passwordHash: await HASH(SEED_PASSWORD) },
    create: {
      email: "seller-b-owner@avenick.test", passwordHash: await HASH(SEED_PASSWORD),
      firstName: "Seller B", lastName: "Owner", role: UserRole.SELLER_OWNER,
      status: UserStatus.ACTIVE, language: Language.EN,
    },
  });
  const sellerB = await prisma.sellerProfile.upsert({
    where: { userId: sellerBUser.id },
    update: { status: SellerStatus.ACTIVE, deletedAt: null },
    create: {
      userId: sellerBUser.id, businessNameEn: "Emirates Marketplace Tools LLC",
      crNumber: "AE-CERT-SELLER-B", type: SellerType.DISTRIBUTOR, country: Country.AE,
      city: "Abu Dhabi", tier: SellerTier.VERIFIED, status: SellerStatus.ACTIVE,
      commissionRate: 5,
    },
  });

  // ── B2C BUYER ──────────────────────────────────────────────────────────────
  const buyerUser = await prisma.user.upsert({
    where: { email: "buyer@avenick.test" },
    update: {
      // Re-seeding must reset the credential, not preserve it. With
      // `update: {}` an account that already existed kept its previous
      // password while the browser suite typed the new SEED_PASSWORD,
      // which surfaces only as "Invalid email or password" on a
      // screenshot fifteen minutes later.
      passwordHash: await HASH(SEED_PASSWORD),
      status: UserStatus.ACTIVE,
    },
    create: {
      email: "buyer@avenick.test",
      passwordHash: await HASH(SEED_PASSWORD),
      firstName: "Sara",
      lastName: "Al-Mansouri",
      firstNameAr: "سارة",
      lastNameAr: "المنصوري",
      role: UserRole.CONSUMER,
      status: UserStatus.ACTIVE,
      language: Language.AR,
    },
  });

  // ── B2B COMPANY ────────────────────────────────────────────────────────────
  const companyUser = await prisma.user.upsert({
    where: { email: "company@avenick.test" },
    update: {
      // Re-seeding must reset the credential, not preserve it. With
      // `update: {}` an account that already existed kept its previous
      // password while the browser suite typed the new SEED_PASSWORD,
      // which surfaces only as "Invalid email or password" on a
      // screenshot fifteen minutes later.
      passwordHash: await HASH(SEED_PASSWORD),
      status: UserStatus.ACTIVE,
    },
    create: {
      email: "company@avenick.test",
      passwordHash: await HASH(SEED_PASSWORD),
      firstName: "Omar",
      lastName: "Al-Suwaidi",
      firstNameAr: "عمر",
      lastNameAr: "السويدي",
      role: UserRole.COMPANY_ADMIN,
      status: UserStatus.ACTIVE,
      language: Language.AR,
    },
  });

  const company = await prisma.company.upsert({
    where: { country_crNumber: { country: Country.AE, crNumber: "AE-CR-2021-11234" } },
    update: {},
    create: {
      nameEn: "Emirates Construction Group",
      nameAr: "مجموعة الإمارات للإنشاءات",
      crNumber: "AE-CR-2021-11234",
      vatNumber: "AE-VAT-200456789",
      industry: Industry.BUILDING_MATERIALS,
      size: CompanySize.LARGE,
      country: Country.AE,
      city: "Abu Dhabi",
      status: CompanyStatus.ACTIVE,
      creditLimit: 500000,
      paymentTerms: 30,
      members: {
        create: {
          userId: companyUser.id,
          role: UserRole.COMPANY_ADMIN,
          department: "Procurement",
        },
      },
    },
  });
  console.log(`✅ B2B Company: ${company.nameEn}`);

  // ── B2B APPROVAL WORKFLOW ────────────────────────────────────────────────
  await prisma.approvalPolicy.create({
    data: {
      companyId: company.id,
      name: "Procurement manager approval",
      thresholdAmount: 10000,
      currency: Currency.AED,
      approverRole: UserRole.COMPANY_ADMIN,
      isActive: true,
    },
  });

  await prisma.purchaseOrder.createMany({
    data: [
      {
        poNumber: "PO-2026-001",
        companyId: company.id,
        requesterId: companyUser.id,
        status: POStatus.PENDING_APPROVAL,
        currency: Currency.AED,
        total: 28500,
        requiredDate: new Date(Date.now() + 21 * 86400000),
        notes: "Safety helmets and high-visibility vests for the Marina project",
      },
      {
        poNumber: "PO-2026-002",
        companyId: company.id,
        requesterId: companyUser.id,
        approverId: companyUser.id,
        status: POStatus.APPROVED,
        currency: Currency.AED,
        total: 8750,
        requiredDate: new Date(Date.now() + 14 * 86400000),
        notes: "Power tools and replacement drill bits for site operations",
      },
      {
        poNumber: "PO-2026-003",
        companyId: company.id,
        requesterId: companyUser.id,
        approverId: companyUser.id,
        status: POStatus.REJECTED,
        currency: Currency.AED,
        total: 64000,
        notes: "Temporary site-office furniture package",
        rejectionReason: "Please obtain two additional supplier quotations.",
      },
    ],
  });
  console.log("✅ B2B approval policy and purchase orders seeded");

  // ── CATEGORIES ──────────────────────────────────────────────────────────────
  const cats = await Promise.all([
    prisma.category.upsert({
      where: { slug: "industrial-supplies" },
      update: {},
      create: { nameEn: "Industrial Supplies", nameAr: "المستلزمات الصناعية", slug: "industrial-supplies", iconName: "Factory", sortOrder: 1 },
    }),
    prisma.category.upsert({
      where: { slug: "electronics" },
      update: {},
      create: { nameEn: "Electronics", nameAr: "الإلكترونيات", slug: "electronics", iconName: "Cpu", sortOrder: 2 },
    }),
    prisma.category.upsert({
      where: { slug: "office-supplies" },
      update: {},
      create: { nameEn: "Office Supplies", nameAr: "مستلزمات مكتبية", slug: "office-supplies", iconName: "Briefcase", sortOrder: 3 },
    }),
    prisma.category.upsert({
      where: { slug: "safety-ppe" },
      update: {},
      create: { nameEn: "Safety & PPE", nameAr: "معدات السلامة", slug: "safety-ppe", iconName: "ShieldCheck", sortOrder: 4 },
    }),
    prisma.category.upsert({
      where: { slug: "food-hospitality" },
      update: {},
      create: { nameEn: "Food & Hospitality", nameAr: "الأغذية والضيافة", slug: "food-hospitality", iconName: "UtensilsCrossed", sortOrder: 5 },
    }),
    prisma.category.upsert({
      where: { slug: "building-materials" },
      update: {},
      create: { nameEn: "Building Materials", nameAr: "مواد البناء", slug: "building-materials", iconName: "Building2", sortOrder: 6 },
    }),
  ]);
  const [industCat, elecCat, officeCat, safetyCat, foodCat, buildCat] = cats;
  const protectiveWorkwearCat = await prisma.category.upsert({
    where: { slug: "protective-workwear" },
    update: { parentId: safetyCat.id, isActive: true },
    create: {
      nameEn: "Protective Workwear",
      nameAr: "ملابس واقية",
      slug: "protective-workwear",
      iconName: "ShieldCheck",
      sortOrder: 1,
      parentId: safetyCat.id,
    },
  });
  console.log("✅ Categories seeded");

  // ── BRANDS ──────────────────────────────────────────────────────────────────
  const brand3M = await prisma.brand.upsert({
    where: { slug: "3m" },
    update: {},
    create: { nameEn: "3M", nameAr: "ثري إم", slug: "3m", country: Country.AE },
  });
  const brandHoneywell = await prisma.brand.upsert({
    where: { slug: "honeywell" },
    update: {},
    create: { nameEn: "Honeywell", nameAr: "هانيويل", slug: "honeywell", country: Country.AE },
  });
  const brandNavigator = await prisma.brand.upsert({
    where: { slug: "navigator" },
    update: {},
    create: { nameEn: "Navigator", nameAr: "نافيجاتور", slug: "navigator" },
  });

  // ── WAREHOUSES ────────────────────────────────────────────────────────────
  const platformWarehouse = await prisma.warehouse.upsert({
    where: { id: "wh-platform-dubai" },
    update: {},
    create: {
      id: "wh-platform-dubai",
      nameEn: "Avenick Fulfillment Center - Dubai",
      nameAr: "مركز توزيع أفينيك - دبي",
      type: WarehouseType.PLATFORM,
      country: Country.AE,
      city: "Dubai",
      address: "Jebel Ali Free Zone, Dubai, UAE",
      locations: {
        create: [
          { code: "A-01-01", zone: "A", aisle: "01", bin: "01" },
          { code: "A-01-02", zone: "A", aisle: "01", bin: "02" },
          { code: "B-02-01", zone: "B", aisle: "02", bin: "01" },
        ],
      },
    },
  });

  const sellerWarehouse = await prisma.warehouse.upsert({
    where: { id: "wh-seller-dubai" },
    update: {},
    create: {
      id: "wh-seller-dubai",
      sellerId: seller.id,
      nameEn: "Gulf Industrial - Dubai Warehouse",
      nameAr: "مستودع الخليج الصناعي - دبي",
      type: WarehouseType.SELLER,
      country: Country.AE,
      city: "Dubai",
      locations: {
        create: [
          { code: "S-01-01", zone: "S", aisle: "01", bin: "01" },
          { code: "S-01-02", zone: "S", aisle: "01", bin: "02" },
        ],
      },
    },
  });
  console.log("✅ Warehouses seeded");

  const sellerLoc = await prisma.inventoryLocation.findFirst({ where: { warehouseId: sellerWarehouse.id } });
  const platformLoc = await prisma.inventoryLocation.findFirst({ where: { warehouseId: platformWarehouse.id } });
  if (!sellerLoc || !platformLoc) throw new Error("Warehouse locations not found");

  // ── PRODUCTS ───────────────────────────────────────────────────────────────
  type ProductSeed = {
    sku: string;
    slug: string;
    nameEn: string;
    nameAr: string;
    descriptionEn?: string;
    descriptionAr?: string;
    categoryId: string;
    brandId?: string;
    status: ProductStatus;
    isB2C: boolean;
    isB2B: boolean;
    origin: Country;
    moq: number;
    stock: number;
    b2cPrice?: number;
    b2bPrice: number;
    b2bBulkPrice?: number;
    b2bBulkQty?: number;
    listingHealth: number;
    images: { url: string; altEn?: string; altAr?: string; isPrimary: boolean }[];
  };

  const productSeeds: ProductSeed[] = [
    {
      sku: "SAFETY-HELM-ANSI-YEL",
      slug: "safety-helmet-ansi-yellow",
      nameEn: "ANSI Safety Helmet - Yellow",
      nameAr: "خوذة أمان ANSI - أصفر",
      descriptionEn: "High-impact ANSI Z89.1 certified safety helmet for construction and industrial sites.",
      descriptionAr: "خوذة سلامة عالية الصلابة معتمدة وفق معيار ANSI Z89.1 لمواقع البناء والصناعة.",
      categoryId: safetyCat.id, brandId: brand3M.id,
      status: ProductStatus.ACTIVE, isB2C: false, isB2B: true,
      origin: Country.AE, moq: 10,
      stock: 5000, b2bPrice: 18.50, b2bBulkPrice: 15.00, b2bBulkQty: 100,
      listingHealth: 92,
      images: [{
        url: "/catalog/demo/safety-helmet.webp",
        altEn: "Safety helmet in an industrial facility",
        altAr: "خوذة سلامة في منشأة صناعية",
        isPrimary: true,
      }],
    },
    {
      sku: "SAFETY-VEST-HI-VIS-M",
      slug: "hi-vis-safety-vest-medium",
      nameEn: "Hi-Visibility Safety Vest - Medium",
      nameAr: "سترة أمان عاكسة - مقاس متوسط",
      descriptionEn: "EN ISO 20471 Class 2 high-visibility vest for road workers and site personnel.",
      descriptionAr: "سترة عاكسة للرؤية العالية EN ISO 20471 فئة 2 لعمال الطريق وموظفي المواقع.",
      categoryId: protectiveWorkwearCat.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 8000, b2cPrice: 22.00, b2bPrice: 15.00, b2bBulkPrice: 11.50, b2bBulkQty: 50,
      listingHealth: 88,
      images: [{
        url: "/catalog/demo/hi-vis-vest.webp",
        altEn: "Illustrative high-visibility safety vest",
        altAr: "صورة توضيحية لسترة سلامة عالية الوضوح",
        isPrimary: true,
      }],
    },
    {
      sku: "PPE-GLOVES-NITRILE-L",
      slug: "nitrile-gloves-large-100",
      nameEn: "Nitrile Disposable Gloves - Large (Box 100)",
      nameAr: "قفازات نيتريل للاستخدام مرة واحدة - كبير (علبة 100)",
      descriptionEn: "Powder-free nitrile gloves, medical and industrial grade.",
      descriptionAr: "قفازات نيتريل خالية من البودرة، للاستخدام الطبي والصناعي.",
      categoryId: safetyCat.id, brandId: brandHoneywell.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.SA, moq: 1,
      stock: 50000, b2cPrice: 45.00, b2bPrice: 35.00, b2bBulkPrice: 29.00, b2bBulkQty: 100,
      listingHealth: 95,
      images: [{ url: "/catalog/demo/nitrile-gloves.webp", altEn: "Illustrative box of blue nitrile gloves", altAr: "صورة توضيحية لعلبة قفازات نيتريل زرقاء", isPrimary: true }],
    },
    {
      sku: "OFF-A4-PAPER-80GSM-5R",
      slug: "a4-copy-paper-80gsm-box",
      nameEn: "A4 Copier Paper 80gsm - Box (5 Reams)",
      nameAr: "ورق طباعة A4 80 جرام - صندوق (5 رزم)",
      descriptionEn: "Premium A4 white copy paper, 80gsm, 500 sheets per ream.",
      descriptionAr: "ورق طباعة A4 أبيض مميز، 80 جرام، 500 ورقة لكل رزمة.",
      categoryId: officeCat.id, brandId: brandNavigator.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 12000, b2cPrice: 58.00, b2bPrice: 49.00, b2bBulkPrice: 42.00, b2bBulkQty: 50,
      listingHealth: 90,
      images: [{ url: "/catalog/demo/copy-paper.webp", altEn: "Stack of white office copy paper", altAr: "رزمة من ورق الطباعة المكتبي الأبيض", isPrimary: true }],
    },
    {
      sku: "OFF-CHAIR-ERGO-PRO",
      slug: "ergonomic-office-chair-pro",
      nameEn: "Ergonomic Office Chair Pro",
      nameAr: "كرسي مكتب مريح برو",
      descriptionEn: "Fully adjustable ergonomic chair with lumbar support, suitable for long working hours.",
      descriptionAr: "كرسي مكتبي مريح قابل للتعديل الكامل مع دعم قطني، مناسب لساعات العمل الطويلة.",
      categoryId: officeCat.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 320, b2cPrice: 1250.00, b2bPrice: 1100.00, b2bBulkPrice: 980.00, b2bBulkQty: 5,
      listingHealth: 82,
      images: [{
        url: "/catalog/demo/office-chair.webp",
        altEn: "Illustrative ergonomic mesh office chair",
        altAr: "صورة توضيحية لكرسي مكتب مريح شبكي",
        isPrimary: true,
      }],
    },
    {
      sku: "INDUS-PUMP-CENTRI-2HP",
      slug: "centrifugal-pump-2hp",
      nameEn: "Centrifugal Water Pump - 2HP",
      nameAr: "مضخة مياه طاردة مركزية - 2 حصان",
      descriptionEn: "Heavy-duty 2HP centrifugal pump for industrial and agricultural applications.",
      descriptionAr: "مضخة طاردة مركزية 2 حصان للاستخدام الصناعي والزراعي.",
      categoryId: industCat.id,
      status: ProductStatus.ACTIVE, isB2C: false, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 450, b2bPrice: 850.00, b2bBulkPrice: 780.00, b2bBulkQty: 10,
      listingHealth: 78,
      images: [{ url: "/catalog/demo/industrial-pump.webp", altEn: "Industrial water-pumping machinery", altAr: "معدات ضخ مياه صناعية", isPrimary: true }],
    },
    {
      sku: "BUILD-CEMENT-OPC-50KG",
      slug: "opc-cement-50kg-bag",
      nameEn: "OPC Portland Cement 50kg Bag",
      nameAr: "أسمنت بورتلاند OPC كيس 50 كيلو",
      descriptionEn: "Ordinary Portland Cement Grade 42.5N, suitable for all construction applications.",
      descriptionAr: "أسمنت بورتلاند عادي درجة 42.5N، مناسب لجميع تطبيقات البناء.",
      categoryId: buildCat.id,
      status: ProductStatus.ACTIVE, isB2C: false, isB2B: true,
      origin: Country.SA, moq: 50,
      stock: 100000, b2bPrice: 18.50, b2bBulkPrice: 16.00, b2bBulkQty: 500,
      listingHealth: 75,
      images: [{ url: "/catalog/demo/cement-bags.webp", altEn: "Stacked cement bags in a warehouse", altAr: "أكياس أسمنت مكدسة في مستودع", isPrimary: true }],
    },
    {
      sku: "BUILD-REBAR-10MM-12M",
      slug: "steel-rebar-10mm-12m",
      nameEn: "Steel Rebar 10mm × 12m",
      nameAr: "حديد تسليح 10 ملم × 12 متر",
      descriptionEn: "BS4449 Grade 60 deformed steel bar for reinforced concrete construction.",
      descriptionAr: "قضيب فولاذي مشكّل درجة 60 وفق BS4449 للخرسانة المسلحة.",
      categoryId: buildCat.id,
      status: ProductStatus.ACTIVE, isB2C: false, isB2B: true,
      origin: Country.SA, moq: 100,
      stock: 500000, b2bPrice: 12.00, b2bBulkPrice: 10.50, b2bBulkQty: 1000,
      listingHealth: 70,
      images: [{ url: "/catalog/demo/steel-rebar.webp", altEn: "Ribbed steel reinforcement bars", altAr: "قضبان حديد تسليح مضلعة", isPrimary: true }],
    },
    {
      sku: "ELEC-LED-BULB-12W-E27",
      slug: "led-bulb-12w-e27-daylight",
      nameEn: "LED Bulb 12W E27 - Daylight",
      nameAr: "لمبة LED 12 وات E27 - ضوء النهار",
      descriptionEn: "Energy-efficient 12W LED bulb, 6500K daylight, E27 base, 1200 lumens.",
      descriptionAr: "لمبة LED موفرة للطاقة 12 وات، 6500K ضوء نهاري، قاعدة E27، 1200 لومن.",
      categoryId: elecCat.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 25000, b2cPrice: 8.50, b2bPrice: 6.00, b2bBulkPrice: 4.50, b2bBulkQty: 200,
      listingHealth: 85,
      images: [{
        url: "/catalog/demo/led-bulb.webp",
        altEn: "Illustrative 12W E27 LED bulb",
        altAr: "صورة توضيحية لمصباح LED بقدرة 12 وات وقاعدة E27",
        isPrimary: true,
      }],
    },
    {
      sku: "FOOD-DATES-MEDJOOL-1KG",
      slug: "medjool-dates-1kg-premium",
      nameEn: "Premium Medjool Dates 1kg",
      nameAr: "تمر المجدول الفاخر 1 كيلو",
      descriptionEn: "Premium naturally-harvested Medjool dates from Jordan. Halal certified.",
      descriptionAr: "تمر مجدول فاخر طبيعي من الأردن. معتمد حلال.",
      categoryId: foodCat.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.SA, moq: 1,
      stock: 8000, b2cPrice: 95.00, b2bPrice: 78.00, b2bBulkPrice: 68.00, b2bBulkQty: 50,
      listingHealth: 96,
      images: [{ url: "/catalog/demo/medjool-dates.webp", altEn: "Bowl of Medjool dates", altAr: "وعاء من تمر المجدول", isPrimary: true }],
    },
    // Incomplete / suppressed products for demo of product issues
    {
      sku: "DRAFT-PUMP-DIESEL",
      slug: "diesel-pump-draft",
      nameEn: "Diesel Fuel Pump",
      nameAr: "",  // missing Arabic title
      categoryId: industCat.id,
      status: ProductStatus.DRAFT, isB2C: false, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 0, b2bPrice: 0, // no price, no stock
      listingHealth: 15,
      images: [],
    },
    {
      sku: "SUPP-HARDHAT-RED",
      slug: "hard-hat-red-suppressed",
      nameEn: "Hard Hat - Red",
      nameAr: "خوذة صلبة - أحمر",
      categoryId: safetyCat.id,
      status: ProductStatus.SUPPRESSED, isB2C: true, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 200, b2cPrice: 25.00, b2bPrice: 20.00,
      listingHealth: 45,
      images: [{ url: "/catalog/demo/safety-helmet.webp", isPrimary: true }],
    },
    // Products with pricing tiers
    {
      sku: "GLOVES-LATEX-M-100",
      slug: "latex-gloves-medium-100",
      nameEn: "Latex Examination Gloves - Medium (Box 100)",
      nameAr: "قفازات لاتكس للفحص - متوسط (علبة 100)",
      descriptionEn: "High-quality latex examination gloves, suitable for medical and industrial use.",
      descriptionAr: "قفازات لاتكس عالية الجودة للفحص، مناسبة للاستخدام الطبي والصناعي.",
      categoryId: safetyCat.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.SA, moq: 1,
      stock: 30000, b2cPrice: 38.00, b2bPrice: 29.00, b2bBulkPrice: 24.00, b2bBulkQty: 50,
      listingHealth: 88,
      images: [{ url: "/catalog/demo/nitrile-gloves.webp", altEn: "Illustrative box of disposable examination gloves", altAr: "صورة توضيحية لعلبة قفازات فحص للاستعمال مرة واحدة", isPrimary: true }],
    },
    {
      sku: "ELEC-POWER-STRIP-6WAY",
      slug: "power-strip-6-way-surge",
      nameEn: "6-Way Power Strip with Surge Protection",
      nameAr: "وصلة كهربائية 6 منافذ مع حماية من الارتفاع",
      descriptionEn: "6-outlet power strip with surge protection and 1.8m cable.",
      descriptionAr: "وصلة 6 مقابس مع حماية من ارتفاع التيار وكابل 1.8 متر.",
      categoryId: elecCat.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 3500, b2cPrice: 65.00, b2bPrice: 52.00, b2bBulkPrice: 44.00, b2bBulkQty: 20,
      listingHealth: 82,
      images: [{
        url: "/catalog/demo/power-strip.webp",
        altEn: "Illustrative six-outlet power strip with Type G plug",
        altAr: "صورة توضيحية لوصلة كهربائية بستة منافذ وقابس من النوع G",
        isPrimary: true,
      }],
    },
    {
      sku: "FOOD-COFFEE-ARABICA-1KG",
      slug: "arabica-coffee-beans-1kg",
      nameEn: "Arabica Coffee Beans 1kg - Specialty Grade",
      nameAr: "حبوب القهوة العربية 1 كيلو - درجة متخصصة",
      descriptionEn: "Single-origin Yemeni Arabica coffee beans, specialty grade, medium roast.",
      descriptionAr: "حبوب قهوة عربية يمنية من مصدر واحد، درجة متخصصة، تحميص متوسط.",
      categoryId: foodCat.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.SA, moq: 1,
      stock: 4000, b2cPrice: 185.00, b2bPrice: 155.00, b2bBulkPrice: 135.00, b2bBulkQty: 20,
      listingHealth: 90,
      images: [{
        url: "/catalog/demo/coffee-beans.webp",
        altEn: "Illustrative unbranded Arabica coffee bag and beans",
        altAr: "صورة توضيحية لكيس قهوة عربية غير ذي علامة تجارية وحبوب قهوة",
        isPrimary: true,
      }],
    },
    {
      sku: "OFF-DESK-STAND-SIT",
      slug: "standing-desk-electric",
      nameEn: "Electric Height-Adjustable Desk",
      nameAr: "مكتب كهربائي قابل للتعديل الارتفاع",
      descriptionEn: "Electric sit-stand desk with memory settings and cable management tray.",
      descriptionAr: "مكتب كهربائي للوقوف والجلوس مع إعدادات ذاكرة وصينية إدارة كابلات.",
      categoryId: officeCat.id,
      status: ProductStatus.PENDING_REVIEW, isB2C: true, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 150, b2cPrice: 2800.00, b2bPrice: 2450.00,
      listingHealth: 60,
      images: [{ url: "/catalog/demo/standing-desk.webp", isPrimary: true }],
    },
    {
      sku: "INDUS-PIPE-GI-2IN-6M",
      slug: "gi-pipe-2inch-6m",
      nameEn: "Galvanised Iron Pipe 2\" × 6m",
      nameAr: "ماسورة حديد مجلفن 2 بوصة × 6 متر",
      descriptionEn: "BS1387 Medium grade GI pipe for water, gas, and mechanical applications.",
      descriptionAr: "ماسورة حديد مجلفن درجة متوسطة BS1387 للماء والغاز والتطبيقات الميكانيكية.",
      categoryId: buildCat.id,
      status: ProductStatus.ACTIVE, isB2C: false, isB2B: true,
      origin: Country.SA, moq: 20,
      stock: 10000, b2bPrice: 48.00, b2bBulkPrice: 42.00, b2bBulkQty: 100,
      listingHealth: 72,
      images: [{ url: "/catalog/demo/gi-pipes.webp", altEn: "Metal pipes stored in an industrial warehouse", altAr: "أنابيب معدنية مخزنة في مستودع صناعي", isPrimary: true }],
    },
    {
      sku: "SAFETY-BOOT-STEEL-42",
      slug: "steel-toe-safety-boot-size-42",
      nameEn: "Steel Toe Safety Boot - Size 42",
      nameAr: "حذاء سلامة بمقدمة فولاذية - مقاس 42",
      descriptionEn: "EN ISO 20345 S3 rated safety boot with steel toe cap and penetration-resistant midsole.",
      descriptionAr: "حذاء سلامة معتمد EN ISO 20345 S3 مع مقدمة فولاذية ونعل مقاوم للاختراق.",
      categoryId: safetyCat.id, brandId: brandHoneywell.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 2200, b2cPrice: 285.00, b2bPrice: 240.00, b2bBulkPrice: 210.00, b2bBulkQty: 20,
      listingHealth: 91,
      images: [{ url: "/images/safety-boot.png", isPrimary: true }],
    },
    {
      sku: "ELEC-UPS-600VA",
      slug: "ups-600va-apc",
      nameEn: "UPS 600VA / 360W",
      nameAr: "مزود طاقة لا انقطاعية 600VA / 360W",
      descriptionEn: "Offline UPS 600VA for desktop computers and networking equipment.",
      descriptionAr: "مزود طاقة احتياطي 600VA للكمبيوترات المكتبية ومعدات الشبكات.",
      categoryId: elecCat.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 1800, b2cPrice: 320.00, b2bPrice: 275.00, b2bBulkPrice: 245.00, b2bBulkQty: 10,
      listingHealth: 79,
      images: [{ url: "/catalog/demo/ups-600va.webp", isPrimary: true }],
    },
    {
      sku: "FOOD-WATER-5GAL",
      slug: "purified-water-5-gallon",
      nameEn: "Purified Water 5 Gallon Bottle",
      nameAr: "زجاجة مياه نقية 5 جالون",
      descriptionEn: "Purified drinking water, 18.9 litres. Ideal for office water dispensers.",
      descriptionAr: "مياه شرب نقية 18.9 لتر. مثالية لأجهزة صرف المياه في المكاتب.",
      categoryId: foodCat.id,
      status: ProductStatus.ACTIVE, isB2C: true, isB2B: true,
      origin: Country.AE, moq: 1,
      stock: 20000, b2cPrice: 12.00, b2bPrice: 9.50, b2bBulkPrice: 7.50, b2bBulkQty: 100,
      listingHealth: 84,
      images: [{
        url: "/catalog/demo/water-bottle.webp",
        altEn: "Illustrative five-gallon purified water bottle",
        altAr: "صورة توضيحية لزجاجة مياه نقية سعة خمسة جالونات",
        isPrimary: true,
      }],
    },
  ];

  const createdProducts: { id: string; sku: string }[] = [];

  for (const p of productSeeds) {
    const existing = await prisma.product.findUnique({ where: { sku: p.sku } });
    if (existing) {
      // Re-seeding must RECONCILE an existing listing, not skip it. Skipping is
      // how the storefront ended up empty: rows created by an earlier seed kept
      // isPubliclyDiscoverable = false, every later seed run walked past them,
      // and 19 ACTIVE priced products with images were invisible to the catalogue
      // because discovery requires status ACTIVE *and* the flag.
      //
      // Only the discovery triplet is rewritten. Names, prices, images and
      // health stay as they are, so a listing a human has edited is not
      // clobbered by a fixture.
      await prisma.product.update({
        where: { id: existing.id },
        data: {
          status: p.status,
          isPubliclyDiscoverable: p.isB2C,
          isB2CEnabled: p.isB2C,
          isB2BEnabled: p.isB2B,
          // A listing the catalogue can show has a publication date; ACTIVE with
          // a null publishedAt is a state the governed approval path never emits.
          ...(p.status === ProductStatus.ACTIVE && existing.publishedAt === null
            ? { publishedAt: new Date() }
            : {}),
        },
      });
      // Preserve seller photography, but repair fixture rows that still have
      // no image or only the old placehold.co demo art. This makes re-seeding
      // an existing demo database actually apply the reviewed local assets
      // without overwriting a human-managed listing.
      const currentImages = await prisma.productImage.findMany({
        where: { productId: existing.id },
        select: { url: true },
      });
      const hasReviewedImage = currentImages.some(
        ({ url }) => url.length > 0 && !url.includes("placehold.co"),
      );
      if (!hasReviewedImage && p.images.length > 0) {
        await prisma.$transaction([
          prisma.productImage.deleteMany({ where: { productId: existing.id } }),
          prisma.productImage.createMany({
            data: p.images.map((image, sortOrder) => ({
              productId: existing.id,
              ...image,
              sortOrder,
            })),
          }),
        ]);
      }
      createdProducts.push({ id: existing.id, sku: existing.sku });
      continue;
    }

    const product = await prisma.product.create({
      data: {
        sku: p.sku,
        slug: p.slug,
        nameEn: p.nameEn,
        nameAr: p.nameAr || p.nameEn,
        descriptionEn: p.descriptionEn,
        descriptionAr: p.descriptionAr,
        categoryId: p.categoryId,
        brandId: p.brandId,
        sellerId: seller.id,
        status: p.status,
        isPubliclyDiscoverable: p.isB2C,
        isB2CEnabled: p.isB2C,
        isB2BEnabled: p.isB2B,
        origin: p.origin,
        moq: p.moq,
        listingHealth: p.listingHealth,
        images: { create: p.images.map((img, i) => ({ ...img, sortOrder: i })) },
        prices: {
          create: [
            ...(p.b2cPrice ? [{ type: PricingType.B2C, currency: Currency.AED, minQty: 1, price: p.b2cPrice, vatRate: 5 }] : []),
            { type: PricingType.B2B, currency: Currency.AED, minQty: p.moq, maxQty: p.b2bBulkQty ? p.b2bBulkQty - 1 : null, price: p.b2bPrice, vatRate: 5 },
            ...(p.b2bBulkPrice && p.b2bBulkQty ? [{ type: PricingType.B2B, currency: Currency.AED, minQty: p.b2bBulkQty, price: p.b2bBulkPrice, vatRate: 5 }] : []),
          ].filter(pr => pr.price > 0),
        },
      },
    });

    // Inventory stock
    if (p.stock > 0) {
      await prisma.inventoryStock.create({
        data: {
          productId: product.id,
          locationId: sellerLoc.id,
          qty: p.stock,
          reorderPoint: Math.max(10, Math.round(p.stock * 0.05)),
        },
      });
    }

    createdProducts.push({ id: product.id, sku: product.sku });
  }
  console.log(`✅ Products seeded (${createdProducts.length})`);

  // First-party catalogue sheets give the demo a real, reviewable document
  // journey without pretending an illustrative listing carries a manufacturer
  // certificate. They use same-origin static PDF files, are explicitly typed as
  // DATASHEET, and are idempotently reconciled on repeat seeds.
  const demoDatasheets = [
    {
      sku: "SAFETY-HELM-ANSI-YEL",
      fileName: "avenick-safety-helmet-datasheet.pdf",
      fileUrl: "/catalog/demo/datasheets/safety-helmet.pdf",
    },
    {
      sku: "ELEC-UPS-600VA",
      fileName: "avenick-ups-600va-datasheet.pdf",
      fileUrl: "/catalog/demo/datasheets/ups-600va.pdf",
    },
    {
      sku: "INDUS-PUMP-CENTRI-2HP",
      fileName: "avenick-centrifugal-pump-datasheet.pdf",
      fileUrl: "/catalog/demo/datasheets/industrial-pump.pdf",
    },
  ] as const;
  const reviewedAt = new Date();
  for (const sheet of demoDatasheets) {
    const product = createdProducts.find(({ sku }) => sku === sheet.sku);
    if (!product) continue;
    const existing = await prisma.productComplianceDocument.findFirst({
      where: { productId: product.id, type: DocumentType.DATASHEET, fileName: sheet.fileName },
      select: { id: true },
    });
    const data = {
      productId: product.id,
      sellerId: seller.id,
      type: DocumentType.DATASHEET,
      fileName: sheet.fileName,
      fileUrl: sheet.fileUrl,
      issuingBody: "Avenick catalogue team",
      countries: [] as Country[],
      status: DocumentStatus.APPROVED,
      rejectionReason: null,
      reviewedAt,
    };
    if (existing) {
      await prisma.productComplianceDocument.update({ where: { id: existing.id }, data });
    } else {
      await prisma.productComplianceDocument.create({ data });
    }
  }
  console.log(`✅ Product datasheets seeded (${demoDatasheets.length})`);

  const sellerBProduct = await prisma.product.upsert({
    where: { sku: "CERT-SELLER-B-TOOL" },
    update: { sellerId: sellerB.id, status: ProductStatus.ACTIVE },
    create: {
      sellerId: sellerB.id, categoryId: buildCat.id, sku: "CERT-SELLER-B-TOOL",
      slug: "cert-seller-b-tool", nameEn: "Seller B Certification Tool",
      nameAr: "أداة اعتماد البائع ب", status: ProductStatus.ACTIVE,
      isPubliclyDiscoverable: false, isB2CEnabled: true, isB2BEnabled: true, origin: Country.AE, moq: 1,
      prices: { create: { type: PricingType.B2C, currency: Currency.AED, minQty: 1, price: 200, vatRate: 5 } },
    },
  });

  // ── PRODUCT REVIEWS ─────────────────────────────────────────────────────────
  const REVIEW_SEED = [
    { rating: 5, title: "Exactly as described", body: "Great quality and fast delivery. Will order again for our next site.", verified: true },
    { rating: 4, title: "Good value", body: "Solid product for the price. Packaging could be a little sturdier.", verified: true },
    { rating: 5, title: "Highly recommend", body: "Certified and arrived ahead of schedule. Supplier was responsive.", verified: false },
    { rating: 4, title: "Does the job", body: "Works as expected. Bought in bulk for our facilities team.", verified: true },
  ];
  let reviewCount = 0;
  for (let i = 0; i < Math.min(createdProducts.length, 6); i++) {
    const reviewers = [buyerUser.id, companyUser.id];
    for (let r = 0; r < reviewers.length; r++) {
      const seed = REVIEW_SEED[(i + r) % REVIEW_SEED.length]!;
      await prisma.productReview.upsert({
        where: { productId_userId: { productId: createdProducts[i]!.id, userId: reviewers[r]! } },
        update: {},
        create: {
          productId: createdProducts[i]!.id,
          userId: reviewers[r]!,
          rating: seed.rating,
          title: seed.title,
          body: seed.body,
          isVerified: seed.verified,
        },
      });
      reviewCount++;
    }
  }
  console.log(`✅ Reviews seeded (${reviewCount})`);

  // ── SUPPORT TICKETS ─────────────────────────────────────────────────────────
  const TICKET_SEED = [
    { num: "TKT-2026-0001", uid: buyerUser.id, subject: "Delayed delivery on bulk order", category: "DELIVERY", priority: "HIGH" as const, status: "OPEN" as const, description: "My order was due last week and has not arrived yet.", orderRef: "AVN-2026-0188" },
    { num: "TKT-2026-0002", uid: buyerUser.id, subject: "Wrong item received", category: "PRODUCT", priority: "NORMAL" as const, status: "IN_PROGRESS" as const, description: "Received the wrong size. Need an exchange.", orderRef: null },
    { num: "TKT-2026-0003", uid: companyUser.id, subject: "VAT invoice request", category: "PAYMENT", priority: "NORMAL" as const, status: "RESOLVED" as const, description: "Please re-issue the tax invoice with our updated VAT number.", orderRef: null },
  ];
  for (const t of TICKET_SEED) {
    await prisma.supportTicket.upsert({
      where: { ticketNumber: t.num },
      update: {},
      create: { ticketNumber: t.num, userId: t.uid, subject: t.subject, category: t.category, priority: t.priority, status: t.status, description: t.description, orderRef: t.orderRef },
    });
  }
  console.log(`✅ Support tickets seeded (${TICKET_SEED.length})`);

  // Product issues for demo
  const draftProduct = await prisma.product.findUnique({ where: { sku: "DRAFT-PUMP-DIESEL" } });
  const suppProduct = await prisma.product.findUnique({ where: { sku: "SUPP-HARDHAT-RED" } });
  if (draftProduct) {
    await prisma.productIssue.createMany({
      data: [
        { productId: draftProduct.id, issueType: "MISSING_IMAGES", severity: "ERROR", message: "Product has no images. Add at least 1 image to list.", messageAr: "المنتج ليس له صور. أضف صورة واحدة على الأقل للنشر." },
        { productId: draftProduct.id, issueType: "MISSING_ARABIC_TITLE", severity: "ERROR", message: "Arabic title is missing.", messageAr: "العنوان العربي مفقود." },
        { productId: draftProduct.id, issueType: "NO_PRICE", severity: "ERROR", message: "No price set. Add at least one price tier.", messageAr: "لم يتم تحديد سعر. أضف مستوى سعر واحد على الأقل." },
        { productId: draftProduct.id, issueType: "NO_STOCK", severity: "WARNING", message: "No inventory found for this product.", messageAr: "لا يوجد مخزون لهذا المنتج." },
      ],
      skipDuplicates: true,
    });
  }
  if (suppProduct) {
    await prisma.productIssue.createMany({
      data: [
        { productId: suppProduct.id, issueType: "SUPPRESSED", severity: "ERROR", message: "Product is suppressed due to missing compliance documentation.", messageAr: "تم إيقاف المنتج بسبب نقص وثائق الامتثال." },
        { productId: suppProduct.id, issueType: "MISSING_COMPLIANCE", severity: "WARNING", message: "SASO certificate required for safety equipment sold in KSA.", messageAr: "شهادة SASO مطلوبة لمعدات السلامة المباعة في المملكة." },
      ],
      skipDuplicates: true,
    });
  }

  // Listing health snapshots
  for (const p of productSeeds) {
    const product = await prisma.product.findUnique({ where: { sku: p.sku } });
    if (!product) continue;
    await prisma.listingHealthSnapshot.create({
      data: {
        productId: product.id,
        score: p.listingHealth,
        hasImages: p.images.length > 0,
        hasArabicTitle: !!p.nameAr && p.nameAr.length > 0,
        hasArabicDesc: !!p.descriptionAr,
        hasPrice: p.b2bPrice > 0 || (p.b2cPrice ?? 0) > 0,
        hasStock: p.stock > 0,
        hasCompliance: demoDatasheets.some(({ sku }) => sku === p.sku),
        isApproved: p.status === ProductStatus.ACTIVE,
        hasBrand: !!p.brandId,
      },
    });
  }

  // ── ORDERS ──────────────────────────────────────────────────────────────────
  const p1 = await prisma.product.findUnique({ where: { sku: "SAFETY-HELM-ANSI-YEL" } });
  const p2 = await prisma.product.findUnique({ where: { sku: "PPE-GLOVES-NITRILE-L" } });
  const p3 = await prisma.product.findUnique({ where: { sku: "OFF-A4-PAPER-80GSM-5R" } });

  const shippingAddr = { label: "Site Office", line1: "Al Quoz Industrial Area 3", city: "Dubai", country: "AE" };

  if (p1 && p2) {
    const orderTotal = (18.5 * 50) * 1.05;
    const order1 = await prisma.order.create({
      data: {
        orderNumber: `AVN-2026-00001`,
        userId: companyUser.id,
        companyId: company.id,
        type: OrderType.B2B,
        status: OrderStatus.DELIVERED,
        fulfillment: FulfillmentType.SELLER_FULFILLED,
        currency: Currency.AED,
        subtotal: 18.5 * 50,
        vatAmount: (18.5 * 50) * 0.05,
        total: orderTotal,
        paymentMethod: PaymentMethod.BANK_TRANSFER,
        paymentStatus: PaymentStatus.PAID,
        shippingAddress: shippingAddr,
        items: {
          create: {
            productId: p1.id,
            sellerId: seller.id,
            sku: p1.sku,
            nameEn: p1.nameEn,
            nameAr: p1.nameAr,
            quantity: 50,
            unitPrice: 18.5,
            vatRate: 5,
            vatAmount: 18.5 * 50 * 0.05,
            total: 18.5 * 50 * 1.05,
          },
        },
        statusHistory: {
          create: [
            { status: OrderStatus.CONFIRMED, message: "Order confirmed" },
            { status: OrderStatus.PROCESSING, message: "Processing" },
            { status: OrderStatus.SHIPPED, message: "Shipped via Aramex", actorId: sellerUser.id },
            { status: OrderStatus.DELIVERED, message: "Delivered to customer" },
          ],
        },
        payments: {
          create: { method: PaymentMethod.BANK_TRANSFER, status: PaymentStatus.PAID, amount: orderTotal, currency: Currency.AED, gatewayRef: "BANK-REF-001", paidAt: new Date() },
        },
        commissions: {
          create: { sellerId: seller.id, amount: orderTotal * 0.05, rate: 5, currency: Currency.AED, settledAt: new Date() },
        },
      },
    });

    // Payout
    await prisma.sellerPayout.create({
      data: {
        sellerId: seller.id,
        amount: orderTotal * 0.95,
        currency: Currency.AED,
        status: PayoutStatus.PAID,
        reference: "PAY-2026-001",
        periodFrom: new Date("2026-01-01"),
        periodTo: new Date("2026-01-31"),
        processedAt: new Date(),
        items: {
          create: {
            orderId: order1.id,
            amount: orderTotal,
            commission: orderTotal * 0.05,
            net: orderTotal * 0.95,
          },
        },
      },
    });
  }

  if (p2) {
    await prisma.order.create({
      data: {
        orderNumber: `AVN-2026-00002`,
        userId: buyerUser.id,
        type: OrderType.B2C,
        status: OrderStatus.PROCESSING,
        fulfillment: FulfillmentType.SELLER_FULFILLED,
        currency: Currency.AED,
        subtotal: 45.00 * 3,
        vatAmount: 45.00 * 3 * 0.05,
        total: 45.00 * 3 * 1.05,
        paymentMethod: PaymentMethod.CREDIT_CARD,
        paymentStatus: PaymentStatus.PAID,
        shippingAddress: { label: "Home", line1: "Al Barsha 1", city: "Dubai", country: "AE" },
        items: {
          create: {
            productId: p2.id,
            sellerId: seller.id,
            sku: p2.sku,
            nameEn: p2.nameEn,
            nameAr: p2.nameAr,
            quantity: 3,
            unitPrice: 45.00,
            vatRate: 5,
            vatAmount: 45 * 3 * 0.05,
            total: 45 * 3 * 1.05,
          },
        },
        statusHistory: {
          create: [
            { status: OrderStatus.CONFIRMED, message: "Payment received" },
            { status: OrderStatus.PROCESSING, message: "Preparing your order" },
          ],
        },
        payments: {
          create: { method: PaymentMethod.CREDIT_CARD, status: PaymentStatus.PAID, amount: 45 * 3 * 1.05, currency: Currency.AED, gatewayRef: "MOCK-CC-002", paidAt: new Date() },
        },
        commissions: {
          create: { sellerId: seller.id, amount: 45 * 3 * 1.05 * 0.05, rate: 5, currency: Currency.AED },
        },
      },
    });
  }

  if (p3) {
    await prisma.order.create({
      data: {
        orderNumber: `AVN-2026-00003`,
        userId: companyUser.id,
        companyId: company.id,
        type: OrderType.B2B,
        status: OrderStatus.PENDING_PAYMENT,
        fulfillment: FulfillmentType.SELLER_FULFILLED,
        currency: Currency.AED,
        subtotal: 49.00 * 100,
        vatAmount: 49.00 * 100 * 0.05,
        total: 49.00 * 100 * 1.05,
        paymentMethod: PaymentMethod.BANK_TRANSFER,
        paymentStatus: PaymentStatus.UNPAID,
        shippingAddress: shippingAddr,
        items: {
          create: {
            productId: p3.id,
            sellerId: seller.id,
            sku: p3.sku,
            nameEn: p3.nameEn,
            nameAr: p3.nameAr,
            quantity: 100,
            unitPrice: 49.00,
            vatRate: 5,
            vatAmount: 49 * 100 * 0.05,
            total: 49 * 100 * 1.05,
          },
        },
        statusHistory: {
          create: [{ status: OrderStatus.PENDING_PAYMENT, message: "Awaiting bank transfer" }],
        },
      },
    });
  }
  if (p1) {
    await prisma.order.create({
      data: {
        orderNumber: "AVN-CERT-MULTI-SELLER", userId: buyerUser.id, type: OrderType.B2C,
        status: OrderStatus.DELIVERED, fulfillment: FulfillmentType.SELLER_FULFILLED,
        currency: Currency.AED, subtotal: 300, vatAmount: 15, total: 315,
        paymentMethod: PaymentMethod.CREDIT_CARD, paymentStatus: PaymentStatus.PAID,
        shippingAddress: { label: "Certification", line1: "Pilot Lane", city: "Dubai", country: "AE" },
        items: { create: [
          { productId: p1.id, sellerId: seller.id, sku: p1.sku, nameEn: p1.nameEn, nameAr: p1.nameAr, quantity: 2, unitPrice: 50, vatRate: 5, vatAmount: 5, total: 105 },
          { productId: sellerBProduct.id, sellerId: sellerB.id, sku: sellerBProduct.sku, nameEn: sellerBProduct.nameEn, nameAr: sellerBProduct.nameAr, quantity: 1, unitPrice: 200, vatRate: 5, vatAmount: 10, total: 210 },
        ] },
      },
    });
  }
  console.log("✅ Orders seeded");

  // ── RFQs ────────────────────────────────────────────────────────────────────
  const rfqProduct = await prisma.product.findUnique({ where: { sku: "BUILD-CEMENT-OPC-50KG" } });
  await prisma.rFQRequest.create({
    data: {
      rfqNumber: "RFQ-2026-001",
      buyerId: companyUser.id,
      companyId: company.id,
      sellerId: seller.id,
      status: RFQStatus.SUBMITTED,
      currency: Currency.AED,
      notes: "Need 5000 bags for Q2 project. Delivery to Abu Dhabi.",
      requiredBy: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      items: {
        create: [
          { nameEn: "OPC Portland Cement 50kg", productId: rfqProduct?.id, quantity: 5000 },
        ],
      },
    },
  });

  await prisma.rFQRequest.create({
    data: {
      rfqNumber: "RFQ-2026-002",
      buyerId: companyUser.id,
      companyId: company.id,
      sellerId: seller.id,
      status: RFQStatus.QUOTED,
      currency: Currency.AED,
      totalQuoted: 37500,
      notes: "Annual supply of safety equipment for 200 workers.",
      items: {
        create: [
          { nameEn: "Safety Helmets", quantity: 200 },
          { nameEn: "Hi-Vis Vests", quantity: 200, unitQuoted: 13.5 },
          { nameEn: "Safety Boots (various sizes)", quantity: 200 },
        ],
      },
    },
  });

  await prisma.rFQRequest.create({
    data: {
      rfqNumber: "RFQ-2026-003",
      buyerId: buyerUser.id,
      status: RFQStatus.DRAFT,
      currency: Currency.AED,
      notes: "Looking for bulk pricing on office supplies.",
      items: {
        create: [
          { nameEn: "A4 Paper Boxes", quantity: 500 },
          { nameEn: "Office Chairs", quantity: 30 },
        ],
      },
    },
  });
  console.log("✅ RFQs seeded");

  // ── MESSAGES ──────────────────────────────────────────────────────────────
  const thread = await prisma.messageThread.create({
    data: {
      sellerId: seller.id,
      buyerId: companyUser.id,
      subject: "RFQ-2026-002: Bulk safety equipment inquiry",
      messages: {
        create: [
          { senderId: companyUser.id, senderType: MessageSenderType.BUYER, body: "Good morning. We need safety equipment for 200 workers for our new project. Can you provide a competitive quote?" },
          { senderId: sellerUser.id, senderType: MessageSenderType.SELLER, body: "Thank you for your inquiry. We can supply all required items. I'll prepare a formal quotation and send it within 24 hours.", isRead: false },
          { senderId: companyUser.id, senderType: MessageSenderType.BUYER, body: "Please also include the SASO certificates for the safety helmets as they are required for the project approval." },
          { senderId: sellerUser.id, senderType: MessageSenderType.SELLER, body: "Understood. All our safety helmets come with SASO certification. I'll include the certificates in the quotation package.", isRead: false },
          { senderId: companyUser.id, senderType: MessageSenderType.BUYER, body: "Perfect. We look forward to receiving your quote.", isRead: false },
        ],
      },
    },
  });
  console.log("✅ Messages seeded");

  // ── SELLER CUSTOMER (CRM) ─────────────────────────────────────────────────
  await prisma.sellerCustomer.upsert({
    where: { sellerId_buyerId: { sellerId: seller.id, buyerId: companyUser.id } },
    update: {},
    create: {
      sellerId: seller.id,
      buyerId: companyUser.id,
      totalOrders: 2,
      totalSpent: 50000,
      currency: Currency.AED,
      lastOrderAt: new Date(),
      tags: ["VIP", "Wholesale", "Construction"],
      notes: "Key account - Emirates Construction Group. Handles large B2B orders.",
      activities: {
        create: [
          { buyerId: companyUser.id, type: "ORDER", orderId: undefined, metadata: { note: "Placed bulk safety equipment order" } },
          { buyerId: companyUser.id, type: "RFQ", metadata: { rfqNumber: "RFQ-2026-002" } },
          { buyerId: companyUser.id, type: "MESSAGE", metadata: { threadId: thread.id } },
        ],
      },
    },
  });
  console.log("✅ CRM seeded");

  // ── AUDIT LOG ─────────────────────────────────────────────────────────────
  await prisma.auditLog.createMany({
    data: [
      { actorId: adminUser.id, entityType: "SellerProfile", entityId: seller.id, action: AuditAction.APPROVE, after: { status: "ACTIVE" } },
      { actorId: adminUser.id, entityType: "SellerDocument", entityId: seller.id, action: AuditAction.APPROVE },
      { actorId: sellerUser.id, sellerId: seller.id, entityType: "Product", entityId: "product", action: AuditAction.CREATE },
    ],
    skipDuplicates: true,
  });

  // ── PENDING SELLER (for admin review demo) ────────────────────────────────
  const pendingSellerUser = await prisma.user.upsert({
    where: { email: "pending-seller@avenick.test" },
    update: {
      // Re-seeding must reset the credential, not preserve it. With
      // `update: {}` an account that already existed kept its previous
      // password while the browser suite typed the new SEED_PASSWORD,
      // which surfaces only as "Invalid email or password" on a
      // screenshot fifteen minutes later.
      passwordHash: await HASH(SEED_PASSWORD),
      status: UserStatus.ACTIVE,
    },
    create: {
      email: "pending-seller@avenick.test",
      passwordHash: await HASH(SEED_PASSWORD),
      firstName: "Khalid",
      lastName: "Al-Otaibi",
      firstNameAr: "خالد",
      lastNameAr: "العتيبي",
      role: UserRole.SELLER_OWNER,
      status: UserStatus.ACTIVE,
      language: Language.AR,
    },
  });

  await prisma.sellerProfile.upsert({
    where: { userId: pendingSellerUser.id },
    update: {},
    create: {
      userId: pendingSellerUser.id,
      businessNameEn: "Saudi Industrial Corp",
      businessNameAr: "شركة الصناعات السعودية",
      crNumber: "SA-CR-2024-99988",
      type: SellerType.MANUFACTURER,
      country: Country.SA,
      city: "Riyadh",
      tier: SellerTier.STANDARD,
      status: SellerStatus.PENDING_REVIEW,
      documents: {
        create: [
          { type: DocumentType.COMMERCIAL_REGISTRATION, fileUrl: "https://placehold.co/400x600?text=CR+Doc", fileName: "cr-doc.pdf", status: DocumentStatus.PENDING_REVIEW },
          { type: DocumentType.VAT_CERTIFICATE, fileUrl: "https://placehold.co/400x600?text=VAT+Doc", fileName: "vat-doc.pdf", status: DocumentStatus.PENDING_REVIEW },
        ],
      },
    },
  });
  console.log("✅ Pending seller seeded (for admin review)");

  console.log("\n🎉 Seed complete!");
  console.log("─────────────────────────────────────────────────────");
  console.log("  admin@avenick.test");
  console.log("  seller@avenick.test");
  console.log("  seller-a-fulfillment@avenick.test");
  console.log("  seller-a-catalog@avenick.test");
  console.log("  seller-b-owner@avenick.test");
  console.log("  buyer@avenick.test");
  console.log("  company@avenick.test");
  console.log("  pending-seller@avenick.test");
  console.log("─────────────────────────────────────────────────────");

  // Echo the generated password once, to this terminal only. If the operator
  // supplied SEED_PASSWORD themselves, it is never echoed back.
  if (SEED_PASSWORD_WAS_GENERATED) {
    console.log(`\n  Generated seed password: ${SEED_PASSWORD}`);
    console.log("  Shown once. Set SEED_PASSWORD to choose your own.");
    console.log("  Do not commit it, paste it into docs, or capture it in screenshots.\n");
  } else {
    console.log("\n  Seed password taken from SEED_PASSWORD.\n");
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
