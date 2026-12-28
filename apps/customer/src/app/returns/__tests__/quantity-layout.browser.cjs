// Run against a seeded disposable loopback app. The customer needs an eligible return order.
// AUDIT_BASE_URL, CUSTOMER_AUDIT_EMAIL, CUSTOMER_AUDIT_PASSWORD; optional AUDIT_EVIDENCE_DIR.
const { chromium, expect } = require('@playwright/test');
const path = require('node:path');
const base = process.env.AUDIT_BASE_URL;
const email = process.env.CUSTOMER_AUDIT_EMAIL;
const password = process.env.CUSTOMER_AUDIT_PASSWORD;
if (!base || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname) || !email || !password) {
  throw new Error('A disposable loopback URL and explicit audit customer credentials are required');
}
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    const submit = page.locator('form:has(#login-email) button[type=submit]');
    await expect(submit).toBeEnabled({ timeout: 60000 });
    await page.locator('#login-email').fill(email);
    await page.locator('#login-password').fill(password);
    await submit.click();
    await page.waitForURL('**/account/orders', { waitUntil: 'domcontentloaded', timeout: 180000 });
    for (const locale of ['en', 'ar']) {
      await context.addCookies([{ name: 'AVENICK_LOCALE', value: locale, url: base }]);
      await page.goto(`${base}/returns`, { waitUntil: 'domcontentloaded', timeout: 180000 });
      const select = page.locator('#return-order');
      await expect(select).toBeEnabled({ timeout: 60000 });
      const orderId = await select.locator('option').evaluateAll(options => options.find(option => option.value)?.value);
      expect(orderId, 'fixture requires an eligible return order').toBeTruthy();
      await select.selectOption(orderId);
      const quantity = page.locator('input[type=number]').first();
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        await quantity.scrollIntoViewIfNeeded();
        const input = await quantity.boundingBox();
        const row = await quantity.locator('..').boundingBox();
        const label = await quantity.locator('..').locator('label').boundingBox();
        expect(input.width, `${locale}/${width}: quantity must leave room for its item label`).toBeLessThanOrEqual(100);
        expect(label.width, `${locale}/${width}: item name remains readable`).toBeGreaterThanOrEqual(80);
        expect(input.x).toBeGreaterThanOrEqual(row.x);
        expect(input.x + input.width).toBeLessThanOrEqual(row.x + row.width);
        if (process.env.AUDIT_EVIDENCE_DIR) {
          await page.screenshot({ path: path.join(process.env.AUDIT_EVIDENCE_DIR, `quantity-${locale}-${width}.png`), animations: 'disabled' });
        }
        console.log(`PASS ${locale}/${width}: quantity ${input.width}px; label ${Math.round(label.width)}px`);
      }
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
