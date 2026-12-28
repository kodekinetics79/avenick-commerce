const { chromium } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const assert = require('node:assert/strict');
const base = process.env.STOREFRONT_AUDIT_URL || 'http://localhost:15100';
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw new Error('Local audit server required');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({viewport:{width:375,height:900},colorScheme:'light',reducedMotion:'reduce'});
  const page = await context.newPage();
  try {
    await page.goto(base+'/categories', {waitUntil:'networkidle',timeout:120000});
    const result = await new AxeBuilder({page}).include('.category-scroll-number').withRules(['color-contrast']).analyze();
    assert.deepEqual(result.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.failureSummary)})),[]);
    console.log('PASS story number contrast on mobile');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
