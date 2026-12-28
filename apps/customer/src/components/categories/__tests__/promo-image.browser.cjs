const { chromium, expect } = require('@playwright/test');
const base = process.env.STOREFRONT_AUDIT_URL || 'http://localhost:15100';
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw new Error('Local audit server required');
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  const context = await browser.newContext({viewport:{width:375,height:900},reducedMotion:'reduce'});
  const page = await context.newPage();
  try {
    await page.goto(base, {waitUntil:'networkidle',timeout:120000});
    const photo = page.locator('.category-scroll-ad-slide[data-active=true] img');
    await expect(photo).toBeAttached();
    await expect.poll(()=>photo.evaluate(img=>img.getBoundingClientRect().height)).toBeGreaterThan(50);
    await photo.scrollIntoViewIfNeeded();
    await expect.poll(()=>photo.evaluate(img=>img.complete && img.naturalWidth>0)).toBe(true);
    console.log('PASS product promo has a rendered, loaded photograph');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
