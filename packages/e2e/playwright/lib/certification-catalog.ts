import { expect, type BrowserContext, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { url } from "../../targets.mjs";

export const CERTIFICATION_CATEGORY = "Certification products";
const CERTIFICATION_PRODUCT_IMAGE = resolve(
  process.cwd(),
  "../../apps/customer/public/catalog/demo/ups-600va.webp",
);

async function createCategory(admin: BrowserContext): Promise<void> {
  const page = await admin.newPage();
  try {
    await page.goto(url("admin", "/categories"), { waitUntil: "domcontentloaded" });
    if ((await page.getByText(CERTIFICATION_CATEGORY, { exact: true }).count()) > 0) return;

    await page.getByRole("button", { name: "New category" }).click();
    const form = page.locator("form").filter({ has: page.getByLabel("Name (English)") });
    await form.getByLabel("Name (English)").fill(CERTIFICATION_CATEGORY);
    await form.getByLabel("Name (Arabic)").fill("منتجات الاختبار");
    await form.getByLabel("Slug").fill("certification-products");
    await form.getByRole("button", { name: "Create category" }).click();
    await expect(page.getByText(CERTIFICATION_CATEGORY, { exact: true }).first()).toBeVisible();
  } finally {
    await page.close();
  }
}

async function selectCategory(page: Page): Promise<void> {
  const category = page.getByRole("combobox", { name: "Category" });
  await category.click();
  await page.getByRole("option", { name: CERTIFICATION_CATEGORY, exact: true }).click();
}

/**
 * Create the taxonomy through the admin console and publish one B2B listing
 * through the seller and admin approvals surfaces. The application seed stays
 * catalogue-free; every row created here crosses the normal validation,
 * permissions, review, and audit paths.
 */
export async function ensureCertificationCategory(admin: BrowserContext): Promise<void> {
  await createCategory(admin);
}

/** Submit a quoteable B2B listing for Seller A or Seller B. */
export async function ensureApprovedQuoteProduct(
  seller: BrowserContext,
  admin: BrowserContext,
  sellerLabel: string,
  token: string,
): Promise<{ id: string; name: string; sku: string }> {
  const sellerSuffix = sellerLabel === "Certification Seller A" ? "A" : "B";
  const name = `Certification quote product — ${sellerSuffix} ${token}`;
  const sku = `CERT-RFQ-${sellerSuffix}-${token}`.toUpperCase();
  const page = await seller.newPage();
  let productId: string;

  try {
    await page.goto(url("seller", "/products/new"), { waitUntil: "domcontentloaded" });
    await page.getByLabel("Product name (English)").fill(name);
    await page
      .getByLabel(/Product name \(Arabic\)/)
      .fill(`منتج عرض سعر للاختبار ${sellerSuffix} ${token}`);
    await page.getByLabel("SKU").fill(sku);
    await page.getByLabel("Minimum order quantity").fill("1");
    await selectCategory(page);

    await page.getByRole("button", { name: "Description" }).click();
    await page
      .getByLabel("English description")
      .fill(
        "Disposable B2B certification listing used to exercise quote submission and purchase-order approval.",
      );

    await page.getByRole("button", { name: "Channels & pricing" }).click();
    await page.getByRole("button", { name: "Add B2B price" }).click();
    await page.getByLabel("Unit price").fill("100");
    await page.getByLabel("Min qty").fill("1");

    await page.getByRole("button", { name: "Stock" }).click();
    await page.getByLabel("Opening stock on hand").fill("40");

    // Publication now requires reviewed media. Exercise the same browser-PUT
    // upload path as the complete catalogue certification instead of bypassing
    // the approval gate with an incomplete disposable listing.
    await page.getByRole("button", { name: "Images" }).click();
    await page.locator('input[type="file"]').setInputFiles(CERTIFICATION_PRODUCT_IMAGE);
    await expect(page.getByText("Primary", { exact: true })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Submit for review" }).click();
    // Submission either navigates to /products or lands back on the form with
    // a validation banner (e.g. media refused). Wait for either, then let the
    // assertions below decide which is a defect.
    await page.waitForURL(
      (current) => current.pathname === "/products" || current.pathname === "/products/new",
      { timeout: 60_000 },
    );
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();

    const edit = page.getByRole("link", { name: new RegExp(`Edit\\s+${escapeRegExp(name)}`) });
    const href = await edit.getAttribute("href");
    productId = href?.match(/^\/products\/([^/]+)\/edit$/)?.[1] ?? "";
    expect(productId, "Seller product list did not expose the submitted listing id").toBeTruthy();
  } finally {
    await page.close();
  }

  // Approve from the queue, as an administrator does: a decision is tied to the
  // version of the listing they were shown.
  const queue = await admin.newPage();
  try {
    await queue.goto(url("admin", "/approvals"), { waitUntil: "domcontentloaded" });
    const reviewRow = queue.getByText(name, { exact: true }).locator("xpath=ancestor::*[contains(@class,'u-ledger-row')][1]");
    await reviewRow.getByRole("button", { name: "Approve" }).click();
    // A recorded approval drains the row; a refused one leaves it in place.
    await expect(reviewRow).toHaveCount(0, { timeout: 30_000 });
  } finally {
    await queue.close();
  }

  return { id: productId, name, sku };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
