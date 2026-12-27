import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { signIn } from "../lib/login";
import { isLocalTarget, url } from "../../targets.mjs";
import en from "../../../../apps/seller/messages/en.json";
import ar from "../../../../apps/seller/messages/ar.json";

// Run explicitly with disposable Task 8 fixtures. Never touch a remote portal.
test.use({ trace: "off", video: "off", screenshot: "off" });
test.beforeEach(() => {
  test.skip(
    process.env.RUN_TASK8_BROWSER !== "1",
    "Requires the Task 8 local disposable UI fixtures.",
  );
  expect(isLocalTarget("seller")).toBe(true);
});
const password = "Task8-local-fixture-2026!";
const routes = [
  "/dashboard",
  "/analytics",
  "/performance",
  "/reports",
  "/products",
  "/inventory",
  "/issues",
  "/orders",
  "/shipments",
  "/returns",
  "/messages",
  "/quotes/submit",
  "/quotes",
  "/payouts",
  "/invoices",
  "/commission",
  "/documents",
  "/onboarding",
  "/compliance",
  "/support/tickets",
  "/support/contact",
  "/settings",
];
for (const locale of ["en", "ar"] as const) {
  test(`owner route census (${locale})`, async ({ page, context }) => {
    test.setTimeout(240_000);
    await context.addCookies([{ name: "AVENICK_LOCALE", value: locale, url: url("seller") }]);
    await signIn(
      page,
      { email: "task8-owner@example.test", portal: "seller", label: "Task 8 owner" },
      password,
    );
    await expect(page).toHaveURL(/\/dashboard$/);
    // Route census: own URL, working main landmark, no error boundary or missing translation.
    for (const route of routes) {
      const response = await page.goto(url("seller", route));
      expect(response?.status(), route).toBe(200);
      expect(new URL(page.url()).pathname).toBe(route);
      const main = page.getByRole("main", { name: "" });
      await expect(page.locator("[data-layer]")).toHaveCount(0);
      await expect(main).toBeVisible();
      await expect(main.locator("h1")).toHaveCount(1);
      expect(await main.innerText()).not.toMatch(
        /seller(?:Shell|Relations|Catalog|Ops)\.[a-z]|Application error|Something went wrong/,
      );
    }
  });
  test(`owner shared navigation, keyboard and mobile (${locale})`, async ({ page, context }) => {
    test.setTimeout(240_000);
    const messages = locale === "ar" ? ar : en;
    const t = messages.sellerShell;
    await context.addCookies([{ name: "AVENICK_LOCALE", value: locale, url: url("seller") }]);
    await signIn(
      page,
      { email: "task8-owner@example.test", portal: "seller", label: "Task 8 owner" },
      password,
    );
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await page.goto(url("seller", "/quotes/submit"));
    await expect(page.locator('nav a[aria-current="page"]')).toHaveCount(1);
    await expect(page.locator('nav a[aria-current="page"]')).toHaveAttribute(
      "href",
      "/quotes/submit",
    );
    const search = page.getByRole("button", { name: /Search|بحث/ });
    await search.click();
    const dialog = page.getByRole("dialog", { name: t.command.dialogLabel });
    const input = dialog.getByRole("combobox");
    await expect(input).toBeFocused();
    const count = await dialog.getByRole("option").count();
    for (let i = 1; i < count; i++) await input.press("ArrowDown");
    await expect(dialog.locator('[role="option"][aria-selected="true"]')).toBeInViewport();
    await input.press("Shift+Tab");
    await expect(dialog.getByRole("option").last()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(input).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toBeFocused();
    await search.click();
    await input.fill(t.nav.items.tickets);
    await input.press("Enter");
    await expect(page).toHaveURL(/\/support\/tickets$/);

    await page.goto(url("seller", "/support/tickets"));
    await page.setViewportSize({ width: 375, height: 812 });
    const menu = page.getByRole("button", { name: t.shell.openMenu, exact: true });
    await menu.click();
    const drawer = page.locator('[data-layer][role="dialog"]');
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole("button", { name: t.shell.closeMenu, exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(drawer.getByRole("button", { name: t.shell.signOut, exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      drawer.getByRole("button", { name: t.shell.closeMenu, exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await menu.click();
    await drawer.locator('a[href="/support/tickets"]').click();
    await expect(drawer).toHaveCount(0);
    await menu.click();
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(drawer).toHaveCount(0);
    await expect(page.locator("#seller-main-content")).not.toHaveCSS("overflow", "hidden");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: t.notifications.trigger, exact: true }).click();
    const panelId = await page
      .getByRole("button", { name: t.notifications.trigger, exact: true })
      .getAttribute("aria-controls");
    const panel = page.locator(`[id="${panelId}"]`);
    const box = await panel.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    await page.keyboard.press("Escape");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    const audit = await new AxeBuilder({ page })
      .include(".seller-shell")
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(
      audit.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n) => n.target),
      })),
    ).toEqual([]);
  });
}
test("catalog staff shortcuts and denied-route recovery", async ({ page }) => {
  await signIn(
    page,
    { email: "task8-staff@example.test", portal: "seller", label: "Task 8 staff" },
    password,
  );
  await expect(page).toHaveURL(/\/products$/);
  await page.getByRole("button", { name: /Account menu/ }).click();
  for (const route of ["/messages", "/performance", "/settings"])
    await expect(page.locator(`a[href="${route}"]`)).toHaveCount(0);
  await page.goto(url("seller", "/settings"));
  await expect(page).toHaveURL(/\/forbidden$/);
  await page.locator('#seller-main-content a[href="/"]').click();
  await expect(page).toHaveURL(/\/products$/);
});
test("pending owner can reach document recovery without pretending storage is configured", async ({
  page,
}) => {
  await signIn(
    page,
    { email: "task8-pending@example.test", portal: "seller", label: "Task 8 pending owner" },
    password,
  );
  await expect(page).toHaveURL(/\/pending$/);
  await page.locator('a[href="/documents"]').click();
  await expect(page).toHaveURL(/\/documents$/);
  await expect(
    page.getByText(en.sellerRelations.upload.storageUnavailable, { exact: true }),
  ).toBeVisible();
});

test.describe("Seller native login contract", () => {
  test.use({ javaScriptEnabled: false });
  test("posts credentials without exposing them in the URL", async ({ page }) => {
    test.skip(
      process.env.RUN_TASK8_BROWSER !== "1",
      "Requires the Task 8 local disposable UI fixtures.",
    );
    await page.goto(url("seller", "/login"));
    const form = page.locator('form:has(input[type="password"])');
    await form.locator('input[type="email"]').fill("task8-nojs@example.test");
    await form.locator('input[type="password"]').fill("synthetic-not-a-real-password");
    await form.locator('button[type="submit"]').click();
    await page.waitForLoadState("load");
    const landed = new URL(page.url());
    expect(landed.searchParams.has("password")).toBe(false);
    expect(landed.searchParams.has("email")).toBe(false);
  });
});
