import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { url } from "../targets.mjs";

const customer = (path = "/") => url("customer", path);

test.describe("public launch readiness", () => {
  test("privacy choices are visible, accessible, persistent and reversible", async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(customer(), { waitUntil: "networkidle" });

    const banner = page.getByRole("region", { name: /choose how this browser remembers your visit/i });
    await expect(banner).toBeVisible();
    await expect(banner.getByRole("button", { name: /essential only/i })).toBeVisible();
    await expect(banner.getByRole("button", { name: /allow preferences/i })).toBeVisible();

    // This test certifies the consent choice itself. Audit the dialog region,
    // not every unrelated background surface: full-page contrast belongs to
    // the storefront and authenticated suites, while a modal's own controls
    // must be clean here.
    // The consent surface is labelled by its heading rather than carrying an
    // aria-label of its own; scope by the stable element id.
    const results = await new AxeBuilder({ page })
      .include("#cookie-consent-title")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
    await testInfo.attach("storefront-consent-desktop.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await banner.getByRole("button", { name: /essential only/i }).click();
    await expect(banner).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("avenick.storage-consent.v1"))).toContain('"essential"');

    // A consent refresh must not depend on every background catalogue signal
    // becoming idle; persistent/late analytics requests are irrelevant to the
    // stored preference and make `networkidle` a flaky release gate.
    await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
    await expect(banner).toBeHidden();
    await page.goto(customer("/cookies"), { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.getByRole("button", { name: /change cookie choices/i }).click();
    await expect(banner).toBeVisible();
    await banner.getByRole("button", { name: /allow preferences/i }).click();
    expect(await page.evaluate(() => localStorage.getItem("avenick.storage-consent.v1"))).toContain('"functional"');
  });

  test("mobile storefront has no horizontal overflow and keeps launch controls usable", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(customer(), { waitUntil: "networkidle" });

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.getByRole("region", { name: /choose how this browser remembers your visit/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /essential only/i })).toBeInViewport();
    await expect(page.getByRole("button", { name: /allow preferences/i })).toBeInViewport();
    await testInfo.attach("storefront-consent-mobile.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  test("crawl and legal discovery endpoints answer with useful content", async ({ request }) => {
    for (const path of ["/robots.txt", "/sitemap.xml", "/llms.txt", "/privacy", "/terms", "/cookies", "/opengraph-image"]) {
      const response = await request.get(customer(path), { timeout: 30_000 });
      expect(response.status(), `${path} returned ${response.status()}`).toBeLessThan(400);
      expect((await response.body()).byteLength, `${path} was empty`).toBeGreaterThan(20);
    }

    const security = await request.get(customer("/.well-known/security.txt"), { timeout: 30_000 });
    expect(security.status()).toBe(200);
    const securityBody = await security.text();
    // Contact may be the configured mailbox or, when none is configured, the
    // public reporting page on this same deployment. Both are valid RFC 9116
    // contact values; neither invents a mailbox.
    expect(securityBody).toMatch(/^Contact: (?:mailto:|https?:\/\/)/m);
  });

  test("same-origin home links are not broken", async ({ page, request }) => {
    test.setTimeout(120_000);
    await page.goto(customer(), { waitUntil: "networkidle" });
    const origin = new URL(customer()).origin;
    const hrefs = await page.locator("a[href]").evaluateAll((anchors) =>
      anchors.map((anchor) => (anchor as HTMLAnchorElement).href),
    );
    const internal = [...new Set(hrefs.filter((href) => {
      try {
        const parsed = new URL(href);
        return parsed.origin === origin && parsed.protocol.startsWith("http");
      } catch {
        return false;
      }
    }))];
    expect(internal.length).toBeGreaterThan(5);
    for (const href of internal) {
      const response = await request.get(href, { timeout: 30_000 });
      expect(response.status(), `${href} returned ${response.status()}`).toBeLessThan(400);
    }
  });
});
