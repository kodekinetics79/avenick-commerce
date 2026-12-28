import AxeBuilder from "@axe-core/playwright";
import { resolve } from "node:path";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { PERSONAS, PERSONA_SET, storageStatePath } from "../../personas.mjs";
import { isLocalTarget, url } from "../../targets.mjs";
import { ensureCertificationCategory } from "../lib/certification-catalog";

const CERTIFICATION_PRODUCT_IMAGE = resolve(
  process.cwd(),
  "../../apps/customer/public/catalog/demo/ups-600va.webp",
);

type CatalogProduct = {
  id: string;
  slug: string;
  sku: string;
  nameEn: string;
  status: string;
};

async function authenticatedContext(browser: Browser, persona: keyof typeof PERSONAS) {
  return browser.newContext({
    storageState: storageStatePath(persona),
    viewport: { width: 1440, height: 1000 },
  });
}

async function evidence(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(name);
  await page.screenshot({ path, fullPage: true, animations: "disabled", timeout: 30_000 });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

async function assertNoSeriousA11yViolations(page: Page, testInfo: TestInfo, name: string) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const blocking = result.violations.filter(
    (violation) => violation.impact === "critical" || violation.impact === "serious",
  );
  await testInfo.attach(`${name}.axe.json`, {
    body: JSON.stringify({ url: page.url(), violations: result.violations }, null, 2),
    contentType: "application/json",
  });
  expect(blocking, `${name} has serious or critical WCAG violations`).toEqual([]);
}

async function visibleButton(page: Page, name: string | RegExp) {
  return page.getByRole("button", { name }).filter({ visible: true }).first();
}

async function catalogueSearch(context: BrowserContext, search: string, b2b = false) {
  const response = await context.request.get(
    url("customer", `/api/products?search=${encodeURIComponent(search)}${b2b ? "&b2b=true" : "&b2c=true"}`),
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as { products: CatalogProduct[] };
}

test.describe("seller listing to individual and company orders", () => {
  test.describe.configure({ mode: "serial" });

  test("a reviewed dual-channel listing can be bought on both governed paths without crossing account boundaries", async ({ browser }, testInfo) => {
    test.setTimeout(240_000);
    expect(
      process.env.E2E_ALLOW_CERTIFICATION_WRITES,
      "Refusing a commerce write journey without E2E_ALLOW_CERTIFICATION_WRITES=1",
    ).toBe("1");
    expect(PERSONA_SET, "Commerce certification requires the disposable seed persona set").toBe("seed");
    expect(
      (["customer", "seller", "admin"] as const).every((portal) => isLocalTarget(portal)),
      "Commerce certification writes are restricted to disposable loopback environments",
    ).toBe(true);
    for (const persona of ["buyer", "companyAdmin", "sellerOwner", "admin"] as const) {
      expect(PERSONAS[persona], `Seed persona ${persona} is missing`).toBeTruthy();
    }

    const token = Date.now().toString(36);
    const productName = `Commerce certification relay ${token}`;
    const sku = `E2E-DUAL-${token}`.toUpperCase();
    const b2cPrice = "120";
    const b2bPrice = "6000";

    let seller: BrowserContext | undefined;
    let admin: BrowserContext | undefined;
    let buyer: BrowserContext | undefined;
    let company: BrowserContext | undefined;
    let listingApproved = false;

    try {
      seller = await authenticatedContext(browser, "sellerOwner");
      admin = await authenticatedContext(browser, "admin");
      buyer = await authenticatedContext(browser, "buyer");
      company = await authenticatedContext(browser, "companyAdmin");

      // A personal buyer is not a company member and must not acquire a B2B
      // context merely by asking for the endpoint or adding ?b2b=true.
      const personalB2B = await buyer.request.get(url("customer", "/api/b2b/context"));
      expect(personalB2B.status()).toBe(401);

      await ensureCertificationCategory(admin);

      const sellerPage = await seller.newPage();
      await sellerPage.goto(url("seller", "/products/new"), { waitUntil: "domcontentloaded" });
      // Next's streamed server tree and hydrated client tree can briefly
      // overlap. Wait for the accessible form to settle instead of choosing
      // arbitrarily between duplicate controls during that transition.
      const productNameField = sellerPage.getByRole("textbox", {
        name: "Product name (English)",
        exact: true,
      });
      await expect(productNameField).toHaveCount(1);
      await productNameField.fill(productName);
      await sellerPage.getByLabel(/Product name \(Arabic\)/).fill(`مرحل اعتماد التجارة ${token}`);
      await sellerPage.getByLabel("SKU").fill(sku);
      await sellerPage.getByLabel("Minimum order quantity").fill("1");

      await sellerPage.getByRole("combobox", { name: "Category" }).click();
      await sellerPage.getByRole("option", { name: "Certification products", exact: true }).click();

      await sellerPage.getByRole("button", { name: "Description" }).click();
      await sellerPage.getByLabel("English description").fill(
        "A dual-channel industrial relay used to certify the complete seller, admin, consumer and company buying journey.",
      );

      await sellerPage.getByRole("button", { name: "Channels & pricing" }).click();
      await sellerPage.getByLabel("Sell to consumers (B2C)").check();
      await sellerPage.getByRole("button", { name: "Add B2C price" }).click();
      await sellerPage.getByRole("button", { name: "Add B2B price" }).click();
      await sellerPage.getByLabel("Unit price").nth(0).fill(b2cPrice);
      await sellerPage.getByLabel("Unit price").nth(1).fill(b2bPrice);
      await sellerPage.getByLabel("Min qty").nth(0).fill("1");
      await sellerPage.getByLabel("Min qty").nth(1).fill("2");

      await sellerPage.getByRole("button", { name: "Stock" }).click();
      await sellerPage.getByLabel("Opening stock on hand").fill("40");

      await sellerPage.getByRole("button", { name: "Images" }).click();
      const objectUploadEvents: Array<Record<string, unknown>> = [];
      sellerPage.on("requestfailed", (request) => {
        if (request.url().includes(":9000/")) {
          objectUploadEvents.push({
            kind: "requestfailed",
            method: request.method(),
            url: request.url().replace(/\?.*$/, "?[redacted]"),
            error: request.failure()?.errorText ?? "unknown",
          });
        }
      });
      sellerPage.on("response", (response) => {
        if (response.url().includes(":9000/")) {
          objectUploadEvents.push({
            kind: "response",
            method: response.request().method(),
            url: response.url().replace(/\?.*$/, "?[redacted]"),
            status: response.status(),
          });
        }
      });
      await sellerPage.locator('input[type="file"]').setInputFiles(CERTIFICATION_PRODUCT_IMAGE);
      await expect.poll(() => objectUploadEvents.length).toBeGreaterThan(0);
      await testInfo.attach("seller-object-upload-network.json", {
        body: JSON.stringify(objectUploadEvents, null, 2),
        contentType: "application/json",
      });
      await expect(sellerPage.getByText("Primary", { exact: true })).toBeVisible();
      await evidence(sellerPage, testInfo, "seller-dual-channel-listing-ready.png");
      await assertNoSeriousA11yViolations(sellerPage, testInfo, "seller-product-create");

      const productCreated = sellerPage.waitForResponse((response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === "/products/new",
      );
      await sellerPage.getByRole("button", { name: "Submit for review" }).click();
      expect((await productCreated).status()).toBeLessThan(400);
      await sellerPage.waitForURL((current) => current.pathname === "/products", { waitUntil: "domcontentloaded" });
      await expect(sellerPage.getByText(productName, { exact: true }).filter({ visible: true }).first()).toBeVisible();
      await expect(sellerPage.getByText("In review", { exact: true }).filter({ visible: true }).first()).toBeVisible();

      const editLink = sellerPage.getByRole("link", { name: new RegExp(`Edit\\s+${productName}`) });
      const editHref = await editLink.getAttribute("href");
      const productId = editHref?.match(/^\/products\/([^/]+)\/edit$/)?.[1];
      expect(productId, "Seller product list did not expose the created listing record").toBeTruthy();

      const beforeApproval = await catalogueSearch(buyer, sku);
      expect(beforeApproval.products, "A pending seller listing leaked into the public catalogue").toEqual([]);

      const adminPage = await admin.newPage();
      await adminPage.goto(url("admin", "/approvals"), { waitUntil: "domcontentloaded" });
      const reviewRow = adminPage.getByText(productName, { exact: true }).locator("xpath=ancestor::*[contains(@class,'u-ledger-row')][1]");
      await expect(reviewRow).toBeVisible();
      await evidence(adminPage, testInfo, "admin-product-review-queue.png");
      await assertNoSeriousA11yViolations(adminPage, testInfo, "admin-product-review");
      await reviewRow.getByRole("button", { name: "Approve" }).click();
      listingApproved = true;

      await expect
        .poll(async () => (await catalogueSearch(buyer!, sku)).products.length, {
          message: "Approved seller listing did not become discoverable",
        })
        .toBe(1);
      const publicProduct = (await catalogueSearch(buyer, sku)).products[0]!;
      expect(publicProduct.sku).toBe(sku);

      const buyerPage = await buyer.newPage();
      await buyerPage.goto(url("customer", `/products/${publicProduct.slug}`), { waitUntil: "domcontentloaded" });
      await expect(buyerPage.getByRole("heading", { name: productName })).toBeVisible();
      await assertNoSeriousA11yViolations(buyerPage, testInfo, "consumer-product-detail");
      await (await visibleButton(buyerPage, "Add to cart")).click();
      const buyerDrawer = buyerPage.getByRole("dialog");
      await expect(buyerDrawer).toBeVisible();
      await buyerDrawer.getByRole("link", { name: /View cart/i }).click();
      await buyerPage.getByRole("link", { name: /^Proceed to checkout$/ }).click();

      await buyerPage.locator("#ck-label").fill("Home");
      await buyerPage.locator("#ck-line1").fill("12 Test Street");
      await buyerPage.locator("#ck-city").fill("Dubai");
      await buyerPage.locator("#ck-country").selectOption("AE");
      await buyerPage.getByRole("button", { name: "Continue to payment" }).click();
      await buyerPage.getByRole("button", { name: "Review order" }).click();
      await evidence(buyerPage, testInfo, "individual-order-review.png");
      await assertNoSeriousA11yViolations(buyerPage, testInfo, "individual-checkout-review");

      const individualOrderResponse = buyerPage.waitForResponse(
        (response) => response.url().endsWith("/api/orders") && response.request().method() === "POST",
      );
      await buyerPage.getByRole("button", { name: /^(?:Place|Submit) order$/ }).click();
      const individualOrderBody = await (await individualOrderResponse).json();
      expect(individualOrderBody.success).toBe(true);
      const individualOrderNumber = String(individualOrderBody.data.orderNumber);
      const buyerOrdersResponse = await buyer.request.get(url("customer", "/api/orders"));
      expect(buyerOrdersResponse.status()).toBe(200);
      const buyerOrdersBody = await buyerOrdersResponse.json();
      const persistedIndividualOrder = buyerOrdersBody.data.find(
        (order: { orderNumber?: string }) => order.orderNumber === individualOrderNumber,
      );
      expect(persistedIndividualOrder?.type).toBe("B2C");
      await expect(buyerPage.getByText(individualOrderNumber, { exact: false })).toBeVisible();
      await evidence(buyerPage, testInfo, "individual-order-confirmed.png");

      const companyCatalog = await catalogueSearch(company, sku, true);
      expect(companyCatalog.products).toHaveLength(1);
      const companyProduct = companyCatalog.products[0]!;
      const companyPage = await company.newPage();
      await companyPage.goto(url("customer", `/products/${companyProduct.slug}?b2b=true&qty=2`), {
        waitUntil: "domcontentloaded",
      });
      await expect(companyPage.getByRole("heading", { name: productName })).toBeVisible();
      await (await visibleButton(companyPage, "Add to cart")).click();
      const companyDrawer = companyPage.getByRole("dialog");
      await expect(companyDrawer).toBeVisible();
      await companyDrawer.getByRole("link", { name: /View cart/i }).click();
      await companyPage.getByRole("link", { name: /purchase order/i }).click();
      await expect(companyPage.getByRole("heading", { name: "Create a purchase order" })).toBeVisible();
      await evidence(companyPage, testInfo, "company-purchase-order-ready.png");
      await assertNoSeriousA11yViolations(companyPage, testInfo, "company-purchase-order-create");
      await companyPage.getByRole("button", { name: "Create purchase order" }).click();
      const poHeading = companyPage.locator("h1");
      await expect(poHeading).toHaveText(/^PO-/);
      const poNumber = (await poHeading.innerText()).trim();

      const purchaseOrdersResponse = await company.request.get(
        url("customer", "/api/b2b/purchase-orders"),
      );
      expect(purchaseOrdersResponse.status()).toBe(200);
      const purchaseOrders = (await purchaseOrdersResponse.json()).data.purchaseOrders as Array<{
        poNumber: string;
        status: string;
      }>;
      const createdPurchaseOrder = purchaseOrders.find((po) => po.poNumber === poNumber);
      expect(createdPurchaseOrder, "The created purchase order is absent from its company register").toBeTruthy();

      await companyPage.goto(url("customer", "/b2b/purchase-orders"), { waitUntil: "domcontentloaded" });
      const poRow = companyPage.getByText(poNumber, { exact: true }).locator("xpath=ancestor::tr[1]");
      if (createdPurchaseOrder!.status === "PENDING_APPROVAL") {
        await poRow.getByRole("button", { name: "Approve", exact: true }).click();
        await expect(poRow.getByText("Approved", { exact: true })).toBeVisible();
      } else {
        expect(createdPurchaseOrder!.status, "A newly created governed purchase order must be approved or awaiting approval").toBe("APPROVED");
        await expect(poRow.getByText("Approved", { exact: true })).toBeVisible();
      }
      await evidence(companyPage, testInfo, "company-purchase-order-approved.png");
      await poRow.getByRole("button", { name: "Place order" }).click();
      await companyPage.waitForURL((current) => current.pathname === "/b2b/purchase-orders" && current.searchParams.get("poDone") === "order");
      await expect(companyPage.getByText("The order is placed.", { exact: true })).toBeVisible();
      await evidence(companyPage, testInfo, "company-order-placed.png");

      const sellerOrders = await seller.request.get(url("seller", "/api/seller/orders?limit=100"));
      expect(sellerOrders.status()).toBe(200);
      const sellerOrderBody = await sellerOrders.json();
      const sellerProjection = JSON.stringify(sellerOrderBody);
      expect(sellerProjection).toContain(sku);
      expect(sellerProjection).toContain(individualOrderNumber);
      expect((sellerProjection.match(new RegExp(sku, "g")) ?? []).length).toBeGreaterThanOrEqual(2);

      await testInfo.attach("catalog-to-orders-persistence.json", {
        body: JSON.stringify(
          {
            productId,
            sku,
            slug: publicProduct.slug,
            individualOrderNumber,
            companyPurchaseOrderNumber: poNumber,
            sellerProjectionContainsBothOrders: true,
          },
          null,
          2,
        ),
        contentType: "application/json",
      });
    } finally {
      // The journey creates real orders, so seller-side archive is correctly
      // blocked by outstanding fulfilment. Platform suppression is the safe
      // reversible cleanup: it keeps the order evidence while ensuring a
      // certification SKU never leaks into a reused local demo catalogue.
      if (listingApproved && admin) {
        const cleanupPage = await admin.newPage();
        try {
          await cleanupPage.goto(url("admin", "/products?status=ACTIVE"), { waitUntil: "domcontentloaded" });
          const cleanupRow = cleanupPage
            .getByText(productName, { exact: true })
            .locator("xpath=ancestor::tr[1]");
          if (await cleanupRow.isVisible()) {
            await cleanupRow.getByRole("button", { name: "Suppress" }).click();
            await cleanupRow.getByLabel("Reason the seller will see").fill(
              "Automated commerce certification cleanup; order evidence retained.",
            );
            await cleanupRow.getByRole("button", { name: "Confirm suppression" }).click();
            await expect(cleanupRow).toBeHidden();
            await cleanupPage.goto(url("admin", "/products?status=SUPPRESSED"), {
              waitUntil: "domcontentloaded",
            });
            await expect(cleanupPage.getByText(productName, { exact: true })).toBeVisible();
          }
        } finally {
          await cleanupPage.close();
        }
      }
      await Promise.all([seller?.close(), admin?.close(), buyer?.close(), company?.close()]);
    }
  });
});
