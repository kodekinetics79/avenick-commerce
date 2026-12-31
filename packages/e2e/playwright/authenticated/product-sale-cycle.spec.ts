import AxeBuilder from "@axe-core/playwright";
import { db } from "../../../database/src/index";
import { randomUUID } from "node:crypto";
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

/** `datetime-local` accepts seconds in this control; a whole-minute ISO slice is malformed. */
function localDateTimeValue(date: Date) {
  return date.toISOString().slice(0, 19);
}

async function evidence(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(name);
  await page.screenshot({ path, fullPage: true });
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
    url(
      "customer",
      `/api/products?search=${encodeURIComponent(search)}${b2b ? "&b2b=true" : "&b2c=true"}`,
    ),
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as { products: CatalogProduct[] };
}

test.describe("product sale lifecycle", () => {
  test.describe.configure({ mode: "serial" });

  test("bank transfer purchase reaches delivered verified review through all three portals", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(360_000);
    expect(
      process.env.E2E_ALLOW_CERTIFICATION_WRITES,
      "Refusing a commerce write journey without E2E_ALLOW_CERTIFICATION_WRITES=1",
    ).toBe("1");
    expect(PERSONA_SET, "Commerce certification requires the disposable seed persona set").toBe(
      "seed",
    );
    expect(
      (["customer", "seller", "admin"] as const).every((portal) => isLocalTarget(portal)),
      "Commerce certification writes are restricted to disposable loopback environments",
    ).toBe(true);
    for (const persona of ["buyer", "sellerOwner", "admin"] as const) {
      expect(PERSONAS[persona], `Seed persona ${persona} is missing`).toBeTruthy();
    }

    const database = new URL(process.env.DATABASE_URL || "postgresql://invalid");
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(database.hostname);
    expect(
      /(?:audit|e2e|test|ci)/i.test(database.pathname) ||
        (process.env.CI === "true" && database.pathname === "/avenick"),
    ).toBe(true);
    const token = randomUUID();
    const categoryName = `Sale-cycle category ${token}`;
    const categorySlug = `sale-cycle-${token}`;
    const productName = `Sale cycle certification ${token}`;
    const sku = `E2E-SALE-${token}`.toUpperCase();
    const b2cPrice = "120";
    const b2bPrice = "6000";

    let seller: BrowserContext | undefined;
    let admin: BrowserContext | undefined;
    let buyer: BrowserContext | undefined;
    let publicContext: BrowserContext | undefined;
    let productId = "";
    let orderId = "";
    let phase = "setup";
    const faults: string[] = [];
    const watched: Page[] = [];
    function watch(page: Page) {
      watched.push(page);
      page.on("console", (message) => {
        if (message.type() === "error")
          faults.push(`[${phase}] console at ${page.url()}: ${message.text()}`);
      });
      page.on("pageerror", (error) =>
        faults.push(`[${phase}] pageerror at ${page.url()}: ${error.stack || error.message}`),
      );
      page.on("response", (response) => {
        if (response.status() >= 500)
          faults.push(`HTTP ${response.status()} ${new URL(response.url()).pathname}`);
      });
      page.on("requestfailed", (request) => {
        const target = new URL(request.url());
        if (!["localhost", "127.0.0.1", "[::1]"].includes(target.hostname))
          faults.push(
            `requestfailed: ${target.origin}${target.pathname} ${request.failure()?.errorText}`,
          );
      });
    }

    try {
      seller = await authenticatedContext(browser, "sellerOwner");
      admin = await authenticatedContext(browser, "admin");
      buyer = await authenticatedContext(browser, "buyer");
      publicContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      for (const context of [seller, admin, buyer, publicContext]) context.on("page", watch);

      const categoryPage = await admin.newPage();
      await categoryPage.goto(url("admin", "/categories"));
      await categoryPage.getByRole("button", { name: "New category" }).click();
      const categoryForm = categoryPage
        .locator("form")
        .filter({ has: categoryPage.getByLabel("Name (English)") });
      await categoryForm.getByLabel("Name (English)").fill(categoryName);
      await categoryForm.getByLabel("Name (Arabic)").fill(`فئة الاختبار ${token}`);
      await categoryForm.getByLabel("Slug").fill(categorySlug);
      const categoryCreated = categoryPage.waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/categories",
      );
      await categoryForm.getByRole("button", { name: "Create category" }).click();
      expect((await categoryCreated).status()).toBeLessThan(400);
      await expect(categoryPage.getByText(categoryName, { exact: true }).first()).toBeVisible();
      await categoryPage.close();

      phase = "seller-product-create";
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
      await sellerPage.getByRole("option", { name: categoryName, exact: true }).click();

      await sellerPage.getByRole("button", { name: "Description" }).click();
      await sellerPage
        .getByLabel("English description")
        .fill(
          "A dual-channel industrial relay used to certify payment, delivery and verified purchase reviews.",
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
      const imageUploaded = sellerPage.waitForResponse(
        (r) => r.request().method() === "PUT" && new URL(r.url()).port === "9000",
      );
      await sellerPage.locator('input[type="file"]').setInputFiles(CERTIFICATION_PRODUCT_IMAGE);
      expect((await imageUploaded).ok()).toBe(true);
      await expect.poll(() => objectUploadEvents.length).toBeGreaterThan(0);
      await testInfo.attach("seller-object-upload-network.json", {
        body: JSON.stringify(objectUploadEvents, null, 2),
        contentType: "application/json",
      });
      await expect(sellerPage.getByText("Primary", { exact: true })).toBeVisible();
      await evidence(sellerPage, testInfo, "seller-dual-channel-listing-ready.png");
      await assertNoSeriousA11yViolations(sellerPage, testInfo, "seller-product-create");

      const submitted = sellerPage.waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/products/new",
      );
      await sellerPage.getByRole("button", { name: "Submit for review" }).click();
      expect((await submitted).status()).toBeLessThan(400);
      await sellerPage.waitForURL((current) => current.pathname === "/products");
      await expect(
        sellerPage.getByText(productName, { exact: true }).filter({ visible: true }).first(),
      ).toBeVisible();
      await expect(
        sellerPage.getByText("In review", { exact: true }).filter({ visible: true }).first(),
      ).toBeVisible();

      const editLink = sellerPage.getByRole("link", { name: new RegExp(`Edit\\s+${productName}`) });
      const editHref = await editLink.getAttribute("href");
      productId = editHref?.match(/^\/products\/([^/]+)\/edit$/)?.[1] ?? "";
      expect(
        productId,
        "Seller product list did not expose the created listing record",
      ).toBeTruthy();

      const listing = await db.product.findUniqueOrThrow({
        where: { id: productId },
        include: { images: true, prices: true, inventory: true },
      });
      expect(listing).toMatchObject({
        status: "PENDING_REVIEW",
        isB2CEnabled: true,
        isB2BEnabled: true,
      });
      expect(listing.images).toHaveLength(1);
      expect(new URL(listing.images[0]!.url).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
      expect(listing.inventory).toMatchObject([{ qty: 40, reservedQty: 0 }]);
      expect(
        listing.prices.map((p) => ({ type: p.type, price: Number(p.price), minQty: p.minQty })),
      ).toEqual(
        expect.arrayContaining([
          { type: "B2C", price: 120, minQty: 1 },
          { type: "B2B", price: 6000, minQty: 2 },
        ]),
      );
      const beforeApproval = await catalogueSearch(publicContext, sku);
      expect(
        beforeApproval.products,
        "A pending seller listing leaked into the public catalogue",
      ).toEqual([]);

      phase = "admin-product-approval";
      const adminPage = await admin.newPage();
      await adminPage.goto(url("admin", "/approvals"), { waitUntil: "domcontentloaded" });
      const reviewRow = adminPage
        .getByText(productName, { exact: true })
        .locator("xpath=ancestor::*[contains(@class,'u-ledger-row')][1]");
      await expect(reviewRow).toBeVisible();
      await evidence(adminPage, testInfo, "admin-product-review-queue.png");
      await assertNoSeriousA11yViolations(adminPage, testInfo, "admin-product-review");
      const approved = adminPage.waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/approvals",
      );
      await reviewRow.getByRole("button", { name: "Approve" }).click();
      expect((await approved).status()).toBeLessThan(400);

      await expect
        .poll(async () => (await catalogueSearch(publicContext!, sku)).products.length, {
          message: "Approved seller listing did not become discoverable",
        })
        .toBe(1);
      const publicProduct = (await catalogueSearch(publicContext, sku)).products[0]!;
      expect(publicProduct.sku).toBe(sku);

      phase = "buyer-product-and-checkout";
      const buyerPage = await buyer.newPage();
      await buyerPage.goto(url("customer", `/products/${publicProduct.slug}`), {
        waitUntil: "domcontentloaded",
      });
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
      await buyerPage.locator('input[value="BANK_TRANSFER"]').check();
      await buyerPage.getByRole("button", { name: "Review order" }).click();
      await evidence(buyerPage, testInfo, "individual-order-review.png");
      await assertNoSeriousA11yViolations(buyerPage, testInfo, "individual-checkout-review");

      const individualOrderResponse = buyerPage.waitForResponse(
        (response) =>
          response.url().endsWith("/api/orders") && response.request().method() === "POST",
      );
      await buyerPage.getByRole("button", { name: /^(?:Place|Submit) order$/ }).click();
      const orderResponse = await individualOrderResponse;
      expect(orderResponse.ok()).toBe(true);
      const individualOrderBody = await orderResponse.json();
      expect(individualOrderBody.success).toBe(true);
      const individualOrderNumber = String(individualOrderBody.data.orderNumber);
      orderId = individualOrderBody.data.id;
      const buyerOrdersResponse = await buyer.request.get(url("customer", "/api/orders"));
      expect(buyerOrdersResponse.status()).toBe(200);
      const buyerOrdersBody = await buyerOrdersResponse.json();
      const persistedIndividualOrder = buyerOrdersBody.data.find(
        (order: { orderNumber?: string }) => order.orderNumber === individualOrderNumber,
      );
      expect(persistedIndividualOrder?.type).toBe("B2C");
      await expect(buyerPage.getByText(individualOrderNumber, { exact: false })).toBeVisible();
      await evidence(buyerPage, testInfo, "individual-order-confirmed.png");

      const buyerUser = await db.user.findUniqueOrThrow({ where: { email: PERSONAS.buyer.email } });
      const sellerProfile = await db.sellerProfile.findFirstOrThrow({
        where: { user: { email: PERSONAS.sellerOwner.email } },
      });
      const adminUser = await db.user.findUniqueOrThrow({ where: { email: PERSONAS.admin.email } });
      const readOrder = () =>
        db.order.findUniqueOrThrow({
          where: { id: orderId },
          include: {
            items: true,
            payments: true,
            commissions: true,
            taxInvoices: true,
            statusHistory: { orderBy: { createdAt: "asc" } },
            shipments: { include: { events: { orderBy: { createdAt: "asc" } } } },
          },
        });
      const readStock = () =>
        db.inventoryStock.findMany({ where: { productId }, include: { movements: true } });
      const snapshot = async (name: string) =>
        testInfo.attach(`${name}.db.json`, {
          body: JSON.stringify({ order: await readOrder(), stocks: await readStock() }, null, 2),
          contentType: "application/json",
        });
      const pending = await readOrder();
      expect(pending).toMatchObject({
        userId: buyerUser.id,
        type: "B2C",
        status: "PENDING_PAYMENT",
        paymentStatus: "UNPAID",
        paymentMethod: "BANK_TRANSFER",
        currency: "AED",
      });
      expect(pending.items).toHaveLength(1);
      expect(pending.items[0]).toMatchObject({
        productId,
        sellerId: sellerProfile.id,
        sku,
        quantity: 1,
      });
      expect(Number(pending.items[0]!.unitPrice)).toBe(120);
      expect(Number(pending.items[0]!.vatAmount)).toBe(6);
      expect(Number(pending.items[0]!.total)).toBe(126);
      expect(Number(pending.subtotal)).toBe(120);
      expect(Number(pending.total)).toBe(
        126 + Number(pending.shippingAmount) + Number(pending.shippingVatAmount),
      );
      expect(pending.payments).toHaveLength(1);
      expect(pending.payments[0]).toMatchObject({
        method: "BANK_TRANSFER",
        status: "UNPAID",
        currency: "AED",
      });
      expect(pending.payments[0]!.amount.toString()).toBe(pending.total.toString());
      expect(pending.statusHistory.map((h) => h.status)).toContain("PENDING_PAYMENT");
      expect(await readStock()).toMatchObject([{ qty: 40, reservedQty: 1 }]);
      const eligibilityUrl = url(
        "customer",
        `/api/products/${publicProduct.slug}/reviews/eligibility`,
      );
      const eligibility = async () => {
        const response = await buyer!.request.get(eligibilityUrl);
        expect(response.status()).toBe(200);
        return (await response.json()).data;
      };
      expect(await eligibility()).toMatchObject({ eligible: false, reason: "not-purchased" });
      await snapshot("checkout-pending-payment");

      phase = "admin-bank-payment";
      await adminPage.goto(url("admin", `/payments?search=${individualOrderNumber}`));
      const paymentRow = adminPage
        .locator("tr")
        .filter({ has: adminPage.getByRole("link", { name: individualOrderNumber, exact: true }) });
      await expect(paymentRow).toHaveCount(1);
      const bankReference = `SALE-${token}`;
      await paymentRow
        .getByLabel(`Bank reference for order ${individualOrderNumber}`)
        .fill(bankReference);
      await paymentRow
        .getByLabel(`Amount credited for order ${individualOrderNumber}`)
        .fill(pending.total.toFixed(2));
      await paymentRow
        .getByLabel(`Bank value date for order ${individualOrderNumber}`)
        .fill(new Date().toISOString().slice(0, 10));
      await evidence(adminPage, testInfo, "admin-bank-confirmation-ready.png");
      await assertNoSeriousA11yViolations(adminPage, testInfo, "admin-bank-confirmation");
      const paymentConfirmed = adminPage.waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/payments",
      );
      await paymentRow.getByRole("button", { name: "Confirm", exact: true }).click();
      expect((await paymentConfirmed).status()).toBeLessThan(400);
      await expect.poll(async () => (await readOrder()).paymentStatus).toBe("PAID");
      const paid = await readOrder();
      expect(paid.status).toBe("CONFIRMED");
      expect(paid.payments).toHaveLength(1);
      expect(paid.payments[0]).toMatchObject({
        status: "PAID",
        gatewayRef: bankReference,
        gatewayData: { confirmedByActorId: adminUser.id, bankReference },
      });
      expect(paid.payments[0]!.paidAt).not.toBeNull();
      expect(paid.commissions).toHaveLength(1);
      expect(paid.commissions[0]).toMatchObject({
        sellerId: sellerProfile.id,
        currency: "AED",
        settledAt: null,
      });
      expect(Number(paid.commissions[0]!.rate)).toBe(5);
      expect(Number(paid.commissions[0]!.amount)).toBe(6);
      // A delivery fee is the platform's own supply, so it has its own draft.
      expect(paid.taxInvoices).toHaveLength(Number(paid.shippingAmount) > 0 ? 2 : 1);
      const sellerDrafts = paid.taxInvoices.filter((row) => row.sellerId === sellerProfile.id);
      expect(sellerDrafts).toHaveLength(1);
      expect(sellerDrafts[0]).toMatchObject({
        sellerId: sellerProfile.id,
        submissionStatus: "DRAFT",
        issuedAt: null,
      });
      expect(Number(sellerDrafts[0]!.netAmount)).toBe(120);
      expect(Number(sellerDrafts[0]!.vatAmount)).toBe(6);
      expect(Number(sellerDrafts[0]!.totalAmount)).toBe(126);
      expect(paid.statusHistory.filter((h) => h.status === "CONFIRMED")).toHaveLength(1);
      expect(paid.statusHistory.find((h) => h.status === "CONFIRMED")!.actorId).toBe(adminUser.id);
      await evidence(adminPage, testInfo, "admin-bank-paid.png");
      await snapshot("bank-transfer-paid");

      phase = "seller-shipment";
      await sellerPage.goto(url("seller", `/orders/${orderId}`));
      const shipmentForm = sellerPage
        .locator("form")
        .filter({ has: sellerPage.getByRole("button", { name: "Create shipment", exact: true }) });
      await expect(shipmentForm).toBeVisible();
      await shipmentForm.getByLabel("Carrier (optional)").fill("Certification carrier");
      await shipmentForm.getByLabel("Tracking number (optional)").fill(`TRACK-${token}`);
      await evidence(sellerPage, testInfo, "seller-paid-order.png");
      await assertNoSeriousA11yViolations(sellerPage, testInfo, "seller-order");
      const shipmentCreated = sellerPage.waitForResponse(
        (r) =>
          r.request().method() === "POST" && new URL(r.url()).pathname === `/orders/${orderId}`,
      );
      await shipmentForm.getByRole("button", { name: "Create shipment", exact: true }).click();
      expect((await shipmentCreated).status()).toBeLessThan(400);
      await expect(sellerPage).toHaveURL(/\/shipments/);
      const shipmentRow = sellerPage
        .getByRole("main")
        .locator("li")
        .filter({ hasText: individualOrderNumber });
      await expect(shipmentRow).toContainText(`TRACK-${token}`);
      await expect.poll(async () => (await readOrder()).shipments.length).toBe(1);
      expect((await readOrder()).shipments[0]!.status).toBe("PENDING");
      await evidence(sellerPage, testInfo, "shipment-pending.png");
      const transitions = [
        ["PICKED_UP", /Mark picked up for shipment/, "SHIPPED"],
        ["IN_TRANSIT", /Mark in transit for shipment/, "SHIPPED"],
        ["OUT_FOR_DELIVERY", /Out for delivery for shipment/, "OUT_FOR_DELIVERY"],
        ["DELIVERED", /Mark delivered for shipment/, "DELIVERED"],
      ] as const;
      for (const [status, button, orderStatus] of transitions) {
        // Capture current time after checkout; never backdate before the real order.
        if (status === "PICKED_UP" || status === "DELIVERED") {
          await shipmentRow
            .getByLabel("Actual event date and time (UTC)")
            .fill(localDateTimeValue(new Date()));
        }
        const posted = sellerPage.waitForResponse(
          (r) =>
            r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/shipments"),
        );
        await Promise.all([
          sellerPage.waitForEvent("framenavigated", {
            predicate: (frame) => frame === sellerPage.mainFrame(),
          }),
          shipmentRow.getByRole("button", { name: button }).click(),
        ]);
        expect((await posted).status()).toBeLessThan(400);
        await expect(shipmentRow).toHaveCount(1);
        await expect.poll(async () => (await readOrder()).shipments[0]!.status).toBe(status);
        const current = await readOrder();
        expect(current.status).toBe(orderStatus);
        expect(current.items[0]!.status).toBe(orderStatus);
        const stocks = await readStock();
        expect(stocks).toMatchObject([{ qty: 39, reservedQty: 0 }]);
        expect(stocks.flatMap((s) => s.movements).filter((m) => m.type === "OUT")).toMatchObject([
          { qty: 1, reference: individualOrderNumber, createdBy: sellerProfile.userId },
        ]);
        await evidence(sellerPage, testInfo, `shipment-${status.toLowerCase()}.png`);
        await assertNoSeriousA11yViolations(
          sellerPage,
          testInfo,
          `shipment-${status.toLowerCase()}`,
        );
      }
      await sellerPage.reload();
      await expect(shipmentRow).toContainText("Delivered");
      await expect(
        shipmentRow.getByRole("button", { name: /Mark delivered for shipment/ }),
      ).toHaveCount(0);
      await snapshot("delivered-stock-consumed-once");
      await expect.poll(eligibility).toMatchObject({ eligible: true, reason: "ok" });

      phase = "buyer-review";
      const eligibleResponse = buyerPage.waitForResponse((r) => r.url() === eligibilityUrl);
      await buyerPage.goto(url("customer", `/products/${publicProduct.slug}#reviews`));
      expect((await (await eligibleResponse).json()).data).toMatchObject({
        eligible: true,
        reason: "ok",
      });
      const reviews = buyerPage.locator("#reviews");
      await expect(reviews.getByRole("radiogroup")).toBeVisible();
      await reviews.getByRole("radio", { name: "5 stars", exact: true }).click();
      const title = `Delivered and tested ${token}`;
      const body = `The certification relay arrived intact and performs as expected. Verified sale ${token}.`;
      await reviews.getByLabel("Title (optional)", { exact: true }).fill(title);
      await reviews.locator("#review-body").fill(body);
      await evidence(buyerPage, testInfo, "buyer-eligible-review-form.png");
      await assertNoSeriousA11yViolations(buyerPage, testInfo, "buyer-review-form");
      const reviewPosted = buyerPage.waitForResponse(
        (r) =>
          r.url().endsWith(`/products/${publicProduct.slug}/reviews`) &&
          r.request().method() === "POST",
      );
      await reviews.getByRole("button", { name: "Submit review", exact: true }).click();
      expect((await reviewPosted).status()).toBe(201);
      await expect(
        reviews.getByText("You have already reviewed this product.", { exact: true }),
      ).toBeVisible();
      await expect(reviews.getByRole("button", { name: "Submit review" })).toHaveCount(0);
      expect(await eligibility()).toMatchObject({ eligible: false, reason: "already-reviewed" });
      const storedReviews = await db.productReview.findMany({
        where: { productId, userId: buyerUser.id },
      });
      expect(storedReviews).toHaveLength(1);
      expect(storedReviews[0]).toMatchObject({
        productId,
        userId: buyerUser.id,
        rating: 5,
        title,
        body,
        isVerified: true,
      });
      const reviewAudit = await db.auditLog.findMany({
        where: { entityType: "ProductReview", entityId: storedReviews[0]!.id },
      });
      expect(reviewAudit).toHaveLength(1);
      expect(reviewAudit[0]).toMatchObject({
        actorId: buyerUser.id,
        sellerId: sellerProfile.id,
        action: "CREATE",
        after: { productId, rating: 5, isVerified: true },
      });
      await testInfo.attach("verified-review.db.json", {
        body: JSON.stringify({ reviews: storedReviews, audit: reviewAudit }, null, 2),
        contentType: "application/json",
      });
      const duplicate = await buyer.request.post(
        url("customer", `/api/products/${publicProduct.slug}/reviews`),
        {
          headers: { Origin: new URL(url("customer")).origin },
          data: { rating: 5, title, body },
        },
      );
      expect(duplicate.status()).toBe(409);
      expect((await duplicate.json()).code).toBe("ALREADY_REVIEWED");
      // Observe the actual ordinary reload; no cache-busting or cache-expiry wait.
      const reloadedDetail = buyerPage.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === `/api/products/${publicProduct.slug}` &&
          response.request().method() === "GET",
      );
      await buyerPage.reload({ waitUntil: "domcontentloaded" });
      const detailResponse = await reloadedDetail;
      expect(detailResponse.status()).toBe(200);
      expect(detailResponse.headers()["cache-control"]).toBe("private, no-store");
      const reloadedProduct = await detailResponse.json();
      expect(reloadedProduct.data.reviews).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: storedReviews[0]!.id, title, body }),
        ]),
      );
      await testInfo.attach("review-reload-response.json", {
        body: JSON.stringify(
          {
            cacheControl: detailResponse.headers()["cache-control"],
            reviews: reloadedProduct.data.reviews,
          },
          null,
          2,
        ),
        contentType: "application/json",
      });
      await expect(reviews.getByText(title, { exact: true })).toBeVisible();
      await expect(
        reviews.getByText("You have already reviewed this product.", { exact: true }),
      ).toBeVisible();
      await expect(reviews.getByRole("radiogroup")).toHaveCount(0);
      phase = "public-review";
      const publicPage = await publicContext.newPage();
      await publicPage.goto(url("customer", `/products/${publicProduct.slug}#reviews`));
      const publicReview = publicPage.locator("#reviews li").filter({ hasText: title });
      await expect(publicReview).toHaveCount(1);
      await expect(publicReview.getByText(body, { exact: true })).toBeVisible();
      await expect(publicReview.getByText("Verified", { exact: true })).toBeVisible();
      await evidence(publicPage, testInfo, "public-verified-review.png");
      await assertNoSeriousA11yViolations(publicPage, testInfo, "public-verified-review");
      phase = "seller-final-order";
      await sellerPage.goto(url("seller", `/orders/${orderId}`));
      await expect(sellerPage.getByText("Delivered", { exact: true }).first()).toBeVisible();
      await evidence(sellerPage, testInfo, "seller-delivered-order.png");
      phase = "admin-final-order";
      await adminPage.goto(url("admin", `/orders/${orderId}`));
      await expect(adminPage.getByText("Delivered", { exact: true }).first()).toBeVisible();
      await expect(adminPage.getByText("Paid", { exact: true }).first()).toBeVisible();
      await evidence(adminPage, testInfo, "admin-delivered-paid-order.png");
      await assertNoSeriousA11yViolations(adminPage, testInfo, "admin-delivered-order");
      const finalOrder = await readOrder();
      expect(finalOrder.shipments[0]!.events.map((event) => event.status)).toEqual([
        "PENDING",
        "PICKED_UP",
        "IN_TRANSIT",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
      ]);
      expect(finalOrder.shipments[0]!.shippedAt).not.toBeNull();
      expect(finalOrder.shipments[0]!.deliveredAt).not.toBeNull();
      const finalStock = await readStock();
      expect(finalStock).toMatchObject([{ qty: 39, reservedQty: 0 }]);
      expect(finalStock.flatMap((s) => s.movements).filter((m) => m.type === "OUT")).toHaveLength(
        1,
      );
      expect(await db.productReview.count({ where: { productId, userId: buyerUser.id } })).toBe(1);
      await snapshot("final-sale-cycle");
    } catch (error) {
      await testInfo.attach("journey-failure.txt", {
        body: error instanceof Error ? error.stack || error.message : String(error),
        contentType: "text/plain",
      });
      for (const [index, page] of watched.entries()) {
        if (!page.isClosed())
          await evidence(page, testInfo, `journey-failure-${index}.png`).catch(() => {});
      }
      throw error;
    } finally {
      // Sold rows and append-only audit provenance must survive. Suppress only
      // this UUID-stamped listing; never delete orders/reviews or cascade audit.
      try {
        const listing = await db.product.findUnique({ where: { sku } });
        if (listing) {
          expect(listing.nameEn).toBe(productName);
          productId = listing.id;
          await db.cartItem.deleteMany({ where: { productId } });
          if (listing.status === "ACTIVE" && admin) {
            const cleanupPage = await admin.newPage();
            await cleanupPage.goto(url("admin", "/products?status=ACTIVE"));
            const row = cleanupPage
              .getByText(productName, { exact: true })
              .locator("xpath=ancestor::tr[1]");
            await row.getByRole("button", { name: "Suppress", exact: true }).click();
            await row
              .getByLabel("Reason the seller will see")
              .fill(
                `Sale-cycle ${token} cleanup; preserve order, payment, review and audit evidence.`,
              );
            const suppressed = cleanupPage.waitForResponse(
              (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/products",
            );
            await row.getByRole("button", { name: "Confirm suppression" }).click();
            expect((await suppressed).status()).toBeLessThan(400);
            await expect
              .poll(
                async () =>
                  (await db.product.findUniqueOrThrow({ where: { id: productId } })).status,
              )
              .toBe("SUPPRESSED");
          }
          await db.category.updateMany({
            where: { slug: categorySlug },
            data: { isActive: false },
          });
          await testInfo.attach("cleanup.json", {
            body: JSON.stringify(
              {
                token,
                categorySlug,
                productId,
                orderId,
                status: (await db.product.findUniqueOrThrow({ where: { id: productId } })).status,
                policy:
                  "Stamped cart items removed; listing suppressed if active; stamped category deactivated. Retain listing/media/stock/orders/payments/invoice/commission/review/audit as linked evidence in disposable database; no cascading deletes. Incomplete unapproved listings remain nonpublic.",
              },
              null,
              2,
            ),
            contentType: "application/json",
          });
        } else {
          // If creation failed before a product existed, this category has no
          // sold references; remove only this run's unused taxonomy row.
          await db.category.deleteMany({ where: { slug: categorySlug, products: { none: {} } } });
        }
      } finally {
        for (const [index, page] of watched.entries()) {
          if (!page.isClosed() && testInfo.status !== testInfo.expectedStatus)
            await evidence(page, testInfo, `failure-${index}.png`).catch(() => {});
        }
        await testInfo.attach("browser-health.json", {
          body: JSON.stringify({ faults }, null, 2),
          contentType: "application/json",
        });
        await Promise.all([
          seller?.close(),
          admin?.close(),
          buyer?.close(),
          publicContext?.close(),
        ]);
        await db.$disconnect();
        expect
          .soft(
            faults,
            "Browser journey must have no console/page errors, HTTP 5xx or failed non-loopback requests",
          )
          .toEqual([]);
      }
    }
  });
});
