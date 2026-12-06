import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function signInToSpatialPreview(page: Page) {
  await page.goto("/b2b/spatial-commerce");
  await expect(page).toHaveURL(/\/b2b\/spatial-commerce$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Mechanical SKU explorer|مستكشف/);
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .include("[data-spatial-state]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

test("business workspace exposes the spatial explorer preview entry", async ({ page }) => {
  await page.goto("/b2b");

  const entry = page.getByRole("link", { name: /Open spatial explorer|فتح المستكشف المكاني/ });
  await expect(entry).toBeVisible();
  await entry.click();
  await expect(page).toHaveURL(/\/b2b\/spatial-commerce$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Mechanical SKU explorer|مستكشف/);
});

test("spatial commerce never renders bundled synthetic products", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signInToSpatialPreview(page);

  const shell = page.locator("[data-spatial-state]");
  await expect(shell).toBeVisible();
  await expect(shell.locator('[data-spatial-sku-id]')).toHaveCount(0);
  await expect(page.getByText(/No SKUs|لا توجد رموز/)).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const actionableErrors = consoleErrors.filter((message) => !message.includes("Failed to load resource: the server responded with a status of 404"));
  expect(actionableErrors).toEqual([]);
});

test("keyboard and reduced motion preserve the database-backed empty path", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signInToSpatialPreview(page);

  const shell = page.locator("[data-spatial-state]");
  await expect(shell).toHaveAttribute("data-reduced-motion", "true");
  await expect(page.getByRole("table")).toBeVisible();
  await expect(shell.locator('[data-spatial-sku-id]')).toHaveCount(0);
});

test("mobile is SKU-first and loads the optional viewer on demand", async ({ page }) => {
  await signInToSpatialPreview(page);

  await expect(page.locator('[data-spatial-surface="mobile"]')).toHaveCount(0);
  await expect(page.locator("canvas")).toHaveCount(0);
  await page.getByRole("button", { name: /Show 3D viewer|إظهار العارض/ }).click();
  await expect(page.locator("#spatial-viewer-panel")).toBeVisible();
  await expect(page.locator("canvas")).toBeVisible();
  await expectNoAxeViolations(page);
});

test("Arabic renders with RTL direction and a localized empty catalogue", async ({ page, context }, testInfo) => {
  const baseURL = String(testInfo.project.use.baseURL ?? "http://localhost:13100");
  await context.addCookies([{
    name: "AVENICK_LOCALE",
    value: "ar",
    url: baseURL,
  }]);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signInToSpatialPreview(page);

  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("مستكشف رموز الأصناف الميكانيكية");
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.locator('[data-spatial-sku-id]')).toHaveCount(0);
  await expectNoAxeViolations(page);
});

test("no-WebGL keeps semantic controls and the empty catalogue available", async ({ page, context }) => {
  await context.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signInToSpatialPreview(page);

  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(page.getByText(/Interactive 3D is unavailable|العرض ثلاثي الأبعاد غير متاح/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Mounting plate|لوحة التثبيت/ })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
  await expectNoAxeViolations(page);
});

test("spatial shell has no automated WCAG A/AA violations", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signInToSpatialPreview(page);

  await expectNoAxeViolations(page);
});
