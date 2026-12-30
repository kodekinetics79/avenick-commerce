import { createRequire } from "node:module";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { integrationSuite } from "../testing/integration-db";

/**
 * A built Next app holds two copies of the Prisma runtime: instrumentation
 * creates `globalThis.__prisma` from one, the route bundles that import the
 * services get another. A tagged-template raw query only recognises a
 * `Prisma.sql` fragment made by its own copy, and silently binds any other as a
 * jsonb parameter. Every other suite loads one copy and cannot see that.
 */
const require = createRequire(import.meta.url);

function loadPrismaCopy(): typeof import("@prisma/client") {
  for (const key of Object.keys(require.cache)) {
    if (/[\\/](\.prisma|@prisma)[\\/]client[\\/].*\.js$/.test(key)) delete require.cache[key];
  }
  return require("@prisma/client");
}

const run = integrationSuite();

run("services on a client built by another copy of Prisma", () => {
  const clientCopy = loadPrismaCopy();
  const serviceCopy = loadPrismaCopy();
  const shared = globalThis.__prisma;
  const client = new clientCopy.PrismaClient();
  const sellerId = "no-such-seller";
  let services: {
    finance: typeof import("../services/finance");
    products: typeof import("../services/products");
    reports: typeof import("../services/seller-reports");
    analytics: typeof import("../services/analytics");
  };

  beforeAll(async () => {
    globalThis.__prisma = client;
    vi.resetModules();
    vi.doMock("@prisma/client", () => ({ ...serviceCopy, default: serviceCopy }));
    services = {
      finance: await import("../services/finance"),
      products: await import("../services/products"),
      reports: await import("../services/seller-reports"),
      analytics: await import("../services/analytics"),
    };
  });

  afterAll(async () => {
    vi.doUnmock("@prisma/client");
    globalThis.__prisma = shared;
    await client.$disconnect();
  });

  it("really is running on two copies", async () => {
    const { db } = await import("../client");
    expect(db).toBe(client);
    expect(serviceCopy.Prisma.sql``.constructor).not.toBe(clientCopy.Prisma.sql``.constructor);
    await expect(client.$queryRaw`SELECT 1 WHERE ${serviceCopy.Prisma.sql`TRUE`}`).rejects.toThrow(/jsonb/);
  });

  it("admin finance overview", async () => {
    await expect(services.finance.getFinanceOverview()).resolves.toBeDefined();
  });

  it("admin VAT summary", async () => {
    await expect(services.finance.getVatSummary()).resolves.toBeDefined();
  });

  it("admin supplier performance", async () => {
    await expect(services.analytics.getSupplierPerformance()).resolves.toBeDefined();
  });

  it("seller dashboard", async () => {
    await expect(services.products.getSellerDashboard(sellerId)).resolves.toBeDefined();
  });

  it("seller report totals", async () => {
    await expect(services.reports.getSellerReportTotals(sellerId)).resolves.toBeDefined();
  });
});
