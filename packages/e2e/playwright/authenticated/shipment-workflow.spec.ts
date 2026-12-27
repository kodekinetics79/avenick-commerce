import { expect, test, type Locator } from "@playwright/test";
import { db } from "../../../database/src/index";
import { PERSONAS, SEED_PASSWORD } from "../../personas.mjs";
import { url } from "../../targets.mjs";
import { signIn } from "../lib/login";

// This test creates and deletes a real order. It must never target a remote DB.
test("seller creates and updates shipment details on an isolated order", async ({ page }) => {
  test.setTimeout(120_000);
  const target = new URL(process.env.DATABASE_URL || "postgresql://invalid");
  if (process.env.E2E_ALLOW_CERTIFICATION_WRITES !== "1" || !["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname)) {
    throw new Error("Shipment certification requires explicit writes and a local disposable database");
  }
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const seller = await db.sellerProfile.findFirstOrThrow({ where: { user: { email: PERSONAS.sellerOwner.email } } });
  const buyer = await db.user.findUniqueOrThrow({ where: { email: PERSONAS.buyer.email } });
  const category = await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: `e2e-ship-${stamp}` } });
  let productId = "";
  let orderId = "";
  let warehouseId = "", locationId = "", stockId = "";
  try {
    const product = await db.product.create({ data: { sellerId: seller.id, categoryId: category.id, sku: `E2ESHIP-${stamp}`, slug: `e2e-ship-${stamp}`, nameEn: "Shipment fixture", nameAr: "Shipment fixture", status: "ACTIVE" } });
    productId = product.id;
    warehouseId = (await db.warehouse.create({ data: { sellerId: seller.id, nameEn: stamp, type: "SELLER", country: "AE", city: "Dubai" } })).id;
    locationId = (await db.inventoryLocation.create({ data: { warehouseId, code: "MAIN" } })).id;
    stockId = (await db.inventoryStock.create({ data: { productId, locationId, qty: 2, reservedQty: 1 } })).id;
    const order = await db.order.create({ data: { orderNumber: `E2ESHIP-${stamp}`, userId: buyer.id, type: "B2C", status: "CONFIRMED", createdAt: new Date(Date.now() - 60_000), currency: "AED", subtotal: 100, vatAmount: 5, total: 105, shippingAddress: {}, items: { create: { productId, sellerId: seller.id, sku: product.sku, nameEn: product.nameEn, nameAr: product.nameAr, quantity: 1, unitPrice: 100, vatAmount: 5, total: 105, status: "CONFIRMED" } } } });
    orderId = order.id;
    await signIn(page, PERSONAS.sellerOwner, SEED_PASSWORD);
    // The login helper confirms the cookie and first redirect, not completion
    // of the dashboard's client navigation. Let that navigation finish before
    // opening the order, so it cannot overwrite the test's destination.
    await expect(page).toHaveURL(/\/dashboard(?:[/?#]|$)/);
    await expect(page.getByRole("heading", { name: seller.businessNameEn, exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle", { timeout: 30_000 });
    await page.goto(url("seller", `/orders/${orderId}`));
    // Wait until the order form has hydrated before typing.
    const shipmentForm = page.locator("form").filter({ has: page.getByRole("button", { name: "Create shipment" }) });
    await expect(shipmentForm).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(new RegExp(`/orders/${orderId}$`));
    await page.waitForLoadState("networkidle", { timeout: 30_000 });
    await shipmentForm.getByLabel("Carrier (optional)").fill("Test Carrier");
    await shipmentForm.getByLabel("Tracking number (optional)").fill(`TRACK-${stamp}`);
    await page.getByRole("button", { name: "Create shipment" }).click();
    await expect(page).toHaveURL(/\/shipments/, { timeout: 30_000 });
    const shipment = page.locator("li").filter({ hasText: order.orderNumber });
    // Successful edits and carrier transitions perform a full navigation.
    // Wait for the fresh document before interacting with its next form.
    async function submitAndWaitForReload(button: Locator) {
      await Promise.all([
        page.waitForEvent("framenavigated", { predicate: (frame) => frame === page.mainFrame(), timeout: 30_000 }),
        button.click(),
      ]);
      await page.waitForLoadState("networkidle", { timeout: 30_000 });
      await expect(shipment).toHaveCount(1);
    }
    await expect(shipment).toContainText(`TRACK-${stamp}`);
    await shipment.getByText("Edit carrier and tracking before pickup").click();
    await shipment.getByLabel("Tracking number (optional)").fill(`EDIT-${stamp}`);
    await submitAndWaitForReload(shipment.getByRole("button", { name: "Save details" }));
    await expect.poll(async () => (await db.shipment.findFirstOrThrow({ where: { orderId, sellerId: seller.id } })).trackingNumber).toBe(`EDIT-${stamp}`);
    await expect(shipment).toContainText(`EDIT-${stamp}`);
    // A second edit must use the version refreshed by the first save.
    await shipment.getByLabel("Tracking number (optional)").fill(`SECOND-${stamp}`);
    await submitAndWaitForReload(shipment.getByRole("button", { name: "Save details" }));
    await expect.poll(async () => (await db.shipment.findFirstOrThrow({ where: { orderId, sellerId: seller.id } })).trackingNumber).toBe(`SECOND-${stamp}`);
    await expect(shipment).toContainText(`SECOND-${stamp}`);
    const stored = await db.shipment.findFirstOrThrow({ where: { orderId, sellerId: seller.id } });
    expect(stored).toMatchObject({ status: "PENDING", trackingNumber: `SECOND-${stamp}` });
    // Simulate another operator editing after this page's version was loaded.
    await db.shipment.update({ where: { id: stored.id }, data: {
      trackingNumber: `OTHER-${stamp}`,
      updatedAt: new Date(stored.updatedAt.getTime() + 1000),
    } });
    const trackingInput = shipment.getByLabel("Tracking number (optional)");
    await trackingInput.fill(`UNSAVED-${stamp}`);
    await shipment.getByRole("button", { name: "Save details" }).click();
    await expect(shipment.getByRole("alert")).toHaveText("This shipment has changed. Refresh the page and try again.");
    await expect(trackingInput).toHaveValue(`UNSAVED-${stamp}`);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: stored.id } })).trackingNumber).toBe(`OTHER-${stamp}`);
    expect(await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId: seller.id } })).toMatchObject({ status: "CONFIRMED" });

    await page.reload();
    await page.waitForLoadState("networkidle", { timeout: 30_000 });
    const pickupTime = new Date(Date.now() - 30_000).toISOString().slice(0, 19);
    const eventTime = shipment.getByLabel("Actual event date and time (UTC)");
    await eventTime.fill(pickupTime);
    await submitAndWaitForReload(shipment.getByRole("button", { name: /Mark picked up for shipment/ }));
    await expect.poll(async () => (await db.shipment.findUniqueOrThrow({ where: { id: stored.id } })).status).toBe("PICKED_UP");
    await submitAndWaitForReload(shipment.getByRole("button", { name: /Mark in transit for shipment/ }));
    await expect.poll(async () => (await db.shipment.findUniqueOrThrow({ where: { id: stored.id } })).status).toBe("IN_TRANSIT");
    await submitAndWaitForReload(shipment.getByRole("button", { name: /Out for delivery for shipment/ }));
    await expect.poll(async () => (await db.shipment.findUniqueOrThrow({ where: { id: stored.id } })).status).toBe("OUT_FOR_DELIVERY");
    await expect(eventTime).toHaveValue("");
    const deliveryTime = new Date(Date.now() - 10_000).toISOString().slice(0, 19);
    await eventTime.fill(deliveryTime);
    await submitAndWaitForReload(shipment.getByRole("button", { name: /Mark delivered for shipment/ }));
    await expect.poll(async () => (await db.shipment.findUniqueOrThrow({ where: { id: stored.id } })).status).toBe("DELIVERED");
    await expect(shipment).toContainText("Delivered");
    const completed = await db.shipment.findUniqueOrThrow({ where: { id: stored.id } });
    expect(completed.shippedAt?.toISOString()).toBe(`${pickupTime}.000Z`);
    expect(completed.deliveredAt?.toISOString()).toBe(`${deliveryTime}.000Z`);
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId: seller.id } })).status).toBe("DELIVERED");
    expect(await db.inventoryStock.findUniqueOrThrow({ where: { id: stockId } })).toMatchObject({ qty: 1, reservedQty: 0 });
  } finally {
    if (orderId) {
      const shipments = await db.shipment.findMany({ where: { orderId }, select: { id: true } });
      await db.auditLog.deleteMany({ where: { entityType: "Shipment", entityId: { in: shipments.map((s) => s.id) } } });
      await db.auditLog.deleteMany({ where: { entityType: "OrderSellerFulfillment", entityId: orderId } });
      await db.order.deleteMany({ where: { id: orderId } });
    }
    if (stockId) await db.inventoryMovement.deleteMany({ where: { stockId } });
    if (stockId) await db.inventoryStock.deleteMany({ where: { id: stockId } });
    if (locationId) await db.inventoryLocation.deleteMany({ where: { id: locationId } });
    if (warehouseId) await db.warehouse.deleteMany({ where: { id: warehouseId } });
    if (productId) await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: category.id } });
  }
});

// The order exporter handles buyer-controlled names, so quoting alone is not
// enough: spreadsheet formula cells must remain inert when the CSV is opened.
test("seller order CSV export neutralizes buyer-supplied spreadsheet formulas", async ({ page }) => {
  test.setTimeout(120_000);
  const target = new URL(process.env.DATABASE_URL || "postgresql://invalid");
  if (process.env.E2E_ALLOW_CERTIFICATION_WRITES !== "1" || !["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname)) {
    throw new Error("Order export certification requires explicit writes and a local disposable database");
  }
  const stamp = `export-${Date.now()}`;
  const seller = await db.sellerProfile.findFirstOrThrow({ where: { user: { email: PERSONAS.sellerOwner.email } } });
  const buyer = await db.user.create({ data: { email: `${stamp}@test.invalid`, firstName: "=1+1", lastName: "CSV", role: "CONSUMER", status: "ACTIVE" } });
  const category = await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } });
  let productId = "", orderId = "";
  try {
    const product = await db.product.create({ data: { sellerId: seller.id, categoryId: category.id, sku: stamp, slug: stamp, nameEn: stamp, nameAr: stamp, status: "ACTIVE" } });
    productId = product.id;
    const order = await db.order.create({ data: { orderNumber: stamp, userId: buyer.id, type: "B2C", status: "CONFIRMED", currency: "AED", subtotal: 100, vatAmount: 5, total: 105, shippingAddress: {}, items: { create: { productId, sellerId: seller.id, sku: stamp, nameEn: stamp, nameAr: stamp, quantity: 1, unitPrice: 100, vatAmount: 5, total: 105, status: "CONFIRMED" } } } });
    orderId = order.id;
    await signIn(page, PERSONAS.sellerOwner, SEED_PASSWORD);
    await expect(page).toHaveURL(/\/dashboard(?:[/?#]|$)/);
    await page.waitForLoadState("networkidle", { timeout: 30_000 });
    await page.goto(url("seller", "/orders"));
    await expect(page.getByRole("link", { name: stamp, exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle", { timeout: 30_000 });
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export these rows" }).click(),
    ]);
    const { readFile } = await import("node:fs/promises");
    const csv = await readFile((await download.path())!, "utf8");
    const row = csv.split("\n").find((line) => line.startsWith(`${stamp},`));
    expect(row).toBeTruthy();
    expect(row).toContain(",'=1+1 CSV,");
    expect(row).not.toContain(",=1+1 CSV,");
  } finally {
    if (orderId) await db.order.deleteMany({ where: { id: orderId } });
    if (productId) await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: category.id } });
    await db.user.deleteMany({ where: { id: buyer.id } });
  }
});
