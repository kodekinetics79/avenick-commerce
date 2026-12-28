// Run against the disposable storefront server: STOREFRONT_AUDIT_URL=http://localhost:15100 node .../storefront-navigation.browser.cjs
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const base = process.env.STOREFRONT_AUDIT_URL || 'http://localhost:15100';
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw new Error('Local audit server required');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  const failures = [];
  for (const route of ['/search?q=breaker&q=other', '/products?currency=AED&currency=USD', '/products?moqMin=1&moqMin=5', '/products/audit-breaker-1?currency=AED&currency=USD', '/products?page=banana', '/products?page=999']) {
    try {
      await page.goto(base + route, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.locator('h1').first().waitFor({ timeout: 60000 });
      await page.locator('a[href^="/products/audit-breaker-"]').first().waitFor({timeout:60000});
      const body = await page.locator('body').innerText();
      assert.doesNotMatch(body, /Something went wrong|Application error|NaN|No products match/);
      assert.ok(await page.locator('a[href^="/products/audit-breaker-"]').count(), 'Expected visible catalog products');
      console.log('PASS', route);
    } catch (e) { failures.push({ route, message: e.message }); console.error('FAIL', route, e.message.slice(0,250)); }
  }
  await browser.close();
  assert.equal(failures.length, 0, JSON.stringify(failures));
})().catch(e => { console.error(e); process.exitCode = 1; });
