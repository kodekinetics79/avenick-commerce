import {
  CompanySize,
  CompanyStatus,
  Country,
  Industry,
  Language,
  PrismaClient,
  SellerStatus,
  SellerTier,
  SellerType,
  UserRole,
  UserStatus,
} from "@prisma/client";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";

const prisma = new PrismaClient();
const HASH = (password: string) => bcrypt.hash(password, 12);

/**
 * Development bootstrap.
 *
 * This seed creates ONLY explicit developer identities, memberships and their
 * access roles. It deliberately creates no categories, brands, products,
 * prices, stock, reviews, orders, RFQs or other commercial records. Those are
 * source data and must arrive through the governed catalogue importer or a test
 * fixture, never from application seed literals.
 */
const SEED_PASSWORD_WAS_GENERATED = !process.env.SEED_PASSWORD?.trim();

if (SEED_PASSWORD_WAS_GENERATED && process.env.CI === "true") {
  console.error(
    "SEED_PASSWORD is not set and this is CI.\n" +
      "The browser suite types E2E_SEED_PASSWORD, so a generated password makes every\n" +
      "seeded login fail. Set SEED_PASSWORD, and make sure turbo passes it through:\n" +
      "turbo.json -> tasks -> db:seed -> env must list SEED_PASSWORD.",
  );
  process.exit(1);
}

const SEED_PASSWORD = process.env.SEED_PASSWORD?.trim() || randomBytes(18).toString("base64url");

function assertSafeDatabase() {
  const override = process.env.ALLOW_DESTRUCTIVE_SEED === "1";
  const dbUrl = process.env.DATABASE_URL ?? "";
  const directUrl = process.env.DIRECT_URL ?? "";
  const targets = `${dbUrl} ${directUrl}`.toLowerCase();
  const looksLikeProd =
    targets.includes("neon.tech") &&
    !targets.includes("localhost") &&
    !targets.includes("127.0.0.1");

  if ((process.env.NODE_ENV === "production" || looksLikeProd) && !override) {
    console.error(
      "\nRefusing to reset developer identities against a managed database.\n" +
        "Set ALLOW_DESTRUCTIVE_SEED=1 only for the dedicated development database.\n",
    );
    process.exit(1);
  }
}

async function upsertUser(input: {
  email: string;
  firstName: string;
  lastName: string;
  firstNameAr?: string;
  lastNameAr?: string;
  role: UserRole;
  language?: Language;
}) {
  return prisma.user.upsert({
    where: { email: input.email },
    update: {
      passwordHash: await HASH(SEED_PASSWORD),
      firstName: input.firstName,
      lastName: input.lastName,
      role: input.role,
      status: UserStatus.ACTIVE,
      deletedAt: null,
    },
    create: {
      email: input.email,
      passwordHash: await HASH(SEED_PASSWORD),
      firstName: input.firstName,
      lastName: input.lastName,
      firstNameAr: input.firstNameAr,
      lastNameAr: input.lastNameAr,
      role: input.role,
      status: UserStatus.ACTIVE,
      language: input.language ?? Language.EN,
      emailVerified: new Date(),
    },
  });
}

async function main() {
  assertSafeDatabase();
  console.log("Seeding developer identities only...");

  const admin = await upsertUser({
    email: "admin@avenick.test",
    firstName: "Platform",
    lastName: "Admin",
    role: UserRole.SUPER_ADMIN,
  });
  await prisma.adminProfile.upsert({
    where: { userId: admin.id },
    update: {},
    create: { userId: admin.id },
  });

  const sellerOwner = await upsertUser({
    email: "seller@avenick.test",
    firstName: "Seller",
    lastName: "Owner",
    role: UserRole.SELLER_OWNER,
  });
  const seller = await prisma.sellerProfile.upsert({
    where: { userId: sellerOwner.id },
    update: { status: SellerStatus.ACTIVE, deletedAt: null },
    create: {
      userId: sellerOwner.id,
      businessNameEn: "Certification Seller A",
      businessNameAr: "بائع للتطوير",
      crNumber: "DEV-SELLER",
      type: SellerType.DISTRIBUTOR,
      country: Country.AE,
      city: "Dubai",
      tier: SellerTier.STANDARD,
      status: SellerStatus.ACTIVE,
      commissionRate: 5,
    },
  });

  for (const staff of [
    {
      email: "seller-a-fulfillment@avenick.test",
      firstName: "Seller",
      lastName: "Fulfillment",
      title: "Fulfillment specialist",
      // Catalog staff read inventory but cannot adjust it; the readiness
      // certification requires a staff fixture that can reach /inventory and
      // still sees no "Adjust stock" control.
      permissions: ["orders.view", "orders.fulfill", "inventory.view"],
    },
    {
      email: "seller-a-catalog@avenick.test",
      firstName: "Seller",
      lastName: "Catalog",
      title: "Catalog specialist",
      permissions: ["catalog.view", "catalog.manage"],
    },
  ]) {
    const user = await upsertUser({
      email: staff.email,
      firstName: staff.firstName,
      lastName: staff.lastName,
      role: UserRole.SELLER_STAFF,
    });
    await prisma.sellerMembership.upsert({
      where: { userId: user.id },
      update: {
        sellerId: seller.id,
        title: staff.title,
        permissions: staff.permissions,
        isActive: true,
      },
      create: {
        userId: user.id,
        sellerId: seller.id,
        title: staff.title,
        permissions: staff.permissions,
        isActive: true,
      },
    });
  }

  const sellerBOwner = await upsertUser({
    email: "seller-b-owner@avenick.test",
    firstName: "Seller B",
    lastName: "Owner",
    role: UserRole.SELLER_OWNER,
  });
  await prisma.sellerProfile.upsert({
    where: { userId: sellerBOwner.id },
    update: { status: SellerStatus.ACTIVE, deletedAt: null },
    create: {
      userId: sellerBOwner.id,
      businessNameEn: "Certification Seller B",
      crNumber: "DEV-SELLER-B",
      type: SellerType.DISTRIBUTOR,
      country: Country.AE,
      city: "Abu Dhabi",
      tier: SellerTier.STANDARD,
      status: SellerStatus.ACTIVE,
      commissionRate: 5,
    },
  });

  await upsertUser({
    email: "buyer@avenick.test",
    firstName: "Development",
    lastName: "Buyer",
    role: UserRole.CONSUMER,
  });

  const companyAdmin = await upsertUser({
    email: "company@avenick.test",
    firstName: "Company",
    lastName: "Admin",
    role: UserRole.COMPANY_ADMIN,
  });
  const company = await prisma.company.upsert({
    where: { country_crNumber: { country: Country.AE, crNumber: "DEV-COMPANY" } },
    update: { status: CompanyStatus.ACTIVE, deletedAt: null },
    create: {
      nameEn: "Development Company",
      nameAr: "شركة للتطوير",
      crNumber: "DEV-COMPANY",
      industry: Industry.MANUFACTURING,
      size: CompanySize.MEDIUM,
      country: Country.AE,
      city: "Dubai",
      status: CompanyStatus.ACTIVE,
    },
  });
  await prisma.companyMember.upsert({
    where: { userId: companyAdmin.id },
    update: {
      companyId: company.id,
      role: UserRole.COMPANY_ADMIN,
      isActive: true,
    },
    create: {
      userId: companyAdmin.id,
      companyId: company.id,
      role: UserRole.COMPANY_ADMIN,
      isActive: true,
    },
  });

  await upsertUser({
    email: "pending-seller@avenick.test",
    firstName: "Pending",
    lastName: "Seller",
    role: UserRole.SELLER_OWNER,
  });

  console.log("Developer identities are ready. No catalogue or commercial records were created.");
  if (SEED_PASSWORD_WAS_GENERATED) {
    console.log(`\nGenerated seed password: ${SEED_PASSWORD}`);
    console.log("Shown once. Set SEED_PASSWORD to choose your own.");
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
