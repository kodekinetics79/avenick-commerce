import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { recordProductComplianceDocument } from "../services/product-compliance";
import { reviewProductCompliance } from "../services/admin";
import { getApprovedPublicProductDocument, getProductBySlug } from "../services/products";

const stamp = `doc-validity-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const now = new Date("2030-01-02T00:00:00.000Z");
let owner = "", admin = "", seller = "", product = "", category = "";

integrationSuite()("public product evidence validity window", () => {
  beforeAll(async () => {
    owner = (await db.user.create({ data: { email: `${stamp}-owner@test.invalid`, firstName: "Validity", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" } })).id;
    admin = (await db.user.create({ data: { email: `${stamp}-admin@test.invalid`, firstName: "Validity", lastName: "Admin", role: "ADMIN", status: "ACTIVE" } })).id;
    seller = (await db.sellerProfile.create({ data: { userId: owner, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } })).id;
    category = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
    product = (await db.product.create({ data: { sellerId: seller, categoryId: category, sku: stamp, slug: stamp, nameEn: stamp, nameAr: stamp, status: "ACTIVE", isB2BEnabled: true, isB2CEnabled: true, isPubliclyDiscoverable: true } })).id;
    // Freeze only Date, leaving PostgreSQL I/O and transaction timers real.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });

  afterAll(async () => {
    vi.useRealTimers();
    await db.auditLog.deleteMany({ where: { actorId: { in: [owner, admin] } } });
    await db.product.deleteMany({ where: { id: product } });
    await db.category.deleteMany({ where: { id: category } });
    await db.sellerProfile.deleteMany({ where: { id: seller } });
    await db.user.deleteMany({ where: { id: { in: [owner, admin] } } });
  });

  for (const channel of ["B2B", "B2C"] as const) {
    it.each([
      ["future start", new Date("2030-01-02T00:00:00.001Z"), null, false],
      ["inclusive start", now, null, true],
      ["past start", new Date("2029-01-01"), new Date("2031-01-01"), true],
      ["unbounded window", null, null, true],
      ["exclusive expiry", new Date("2029-01-01"), now, false],
    ] as const)(`${channel}: %s applies to both the file reader and catalog evidence`, async (_label, validFrom, validUntil, visible) => {
      const document = await recordProductComplianceDocument({
        actorId: owner, sellerId: seller, productId: product, type: "DATASHEET",
        fileKey: `private/sellers/${seller}/product-documents/validity-0123456789ab.pdf`, fileName: "evidence.pdf",
        validFrom, validUntil,
      });
      await reviewProductCompliance(document.id, "APPROVED", admin);
      const file = await getApprovedPublicProductDocument(stamp, document.id, channel);
      expect.soft(file !== null).toBe(visible);
      const listing = await getProductBySlug(stamp, channel);
      expect(listing).not.toBeNull();
      expect(listing!.compliance.some((entry) => entry.id === document.id)).toBe(visible);
    });
  }
});
