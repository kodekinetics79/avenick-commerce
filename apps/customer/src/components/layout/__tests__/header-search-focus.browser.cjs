const { chromium, expect } = require('@playwright/test');
const base = process.env.STOREFRONT_AUDIT_URL || 'http://localhost:15100';
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw new Error('Local audit server required');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({viewport:{width:1440,height:900}});
  const page = await context.newPage();
  try {
    const hydrated = page.waitForResponse(r => r.url().includes('/api/auth/session'), { timeout: 90000 }).catch(() => null);
    await page.goto(base + '/', {waitUntil:'domcontentloaded',timeout:90000});
    await hydrated;
    await page.waitForTimeout(1500);
    const input = page.locator('input[role="combobox"]').first();
    await input.fill('breaker');
    await page.getByRole('listbox').first().waitFor({timeout:90000});
    await input.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-activedescendant', /.+/);
    await input.press('Escape');
    await expect(input).toHaveAttribute('aria-expanded','false');
    await expect(input).not.toHaveAttribute('aria-activedescendant', /.+/);
    console.log('PASS header search clears active descendant on Escape');
    await input.fill('breaker');
    await page.getByRole('listbox').first().waitFor();
    await input.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-activedescendant', /.+/);
    await page.getByRole('heading', {level:1}).click();
    await expect(input).toHaveAttribute('aria-expanded','false');
    await expect(input).not.toHaveAttribute('aria-activedescendant', /.+/);
    console.log('PASS header search clears active descendant on blur');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
