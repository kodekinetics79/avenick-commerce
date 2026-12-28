const {chromium,expect}=require('@playwright/test');
const base=process.env.STOREFRONT_AUDIT_URL||'http://localhost:15100';
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw new Error('Local audit server required');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const context=await browser.newContext({viewport:{width:375,height:900},reducedMotion:'reduce'});
 const page=await context.newPage();const failures=[];
 await page.route('**/api/products/audit-breaker-1/recommendations**',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({success:true,data:{related:[],boughtTogether:[],trending:[]}})}));
 const source=await(await context.request.get(base+'/api/products/audit-breaker-1')).json();
 try{
 for(const test of [
  {name:'consumer-disabled',b2b:false,enabled:false},
  {name:'business-disabled',b2b:true,enabled:false},
  {name:'consumer-enabled',b2b:false,enabled:true},
  {name:'business-enabled',b2b:true,enabled:true},
 ]){
  await page.route('**/api/products/audit-breaker-1?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({...source,data:{...source.data,isB2CEnabled:test.b2b?true:test.enabled,isB2BEnabled:test.b2b?test.enabled:true}})}));
  await page.route('**/api/products/audit-breaker-1',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({...source,data:{...source.data,isB2CEnabled:test.b2b?true:test.enabled,isB2BEnabled:test.b2b?test.enabled:true}})}));
  try{
   await page.goto(base+'/products/audit-breaker-1'+(test.b2b?'?b2b=true':''),{waitUntil:'networkidle',timeout:120000});
   await expect(page.getByRole('heading',{level:1,name:'Audit circuit breaker 01'})).toBeVisible();
   const add=page.getByRole('button',{name:'Add to cart',exact:true});
   if(test.enabled){await expect(add.first()).toBeEnabled()}
   else{
    await expect(add).toHaveCount(0);
    await expect(page.locator('a[href^="/quotes/new?product="]').first()).toBeVisible();
    // The mobile duplicate must follow the same policy, including when revealed.
    await page.locator('#reviews').scrollIntoViewIfNeeded();
    await expect(page.getByRole('button',{name:'Add to cart',exact:true})).toHaveCount(0);
   }
   console.log('PASS',test.name);
  }catch(e){failures.push(test.name);console.error('FAIL',test.name,e.message.slice(0,1200))}
  await page.unroute('**/api/products/audit-breaker-1?*');await page.unroute('**/api/products/audit-breaker-1');
 }
 const actual=await(await context.request.get(base+'/api/products/audit-breaker-5')).json();
 await expect(actual.data.isB2CEnabled).toBe(false);
 await expect(actual.data.prices.length).toBeGreaterThan(0);
 await page.goto(base+'/products/audit-breaker-5',{waitUntil:'networkidle',timeout:120000});
 const purchase=page.locator('main [data-rung="3"]').first();
 await expect(purchase.getByText('Price on request',{exact:true})).toBeVisible();
 await expect(purchase.getByRole('button',{name:'Add to cart',exact:true})).toHaveCount(0);
 await expect(purchase.locator('a[href^="/quotes/new?product="]')).toBeVisible();
 const listing=await(await context.request.get(base+'/api/products?search=SFA-005')).json();
 await expect(listing.products[0].sellableInChannel).toBe(false);
 await expect(listing.products[0].cardPrice.amount).toBe(105);
 if(process.env.STOREFRONT_EVIDENCE_DIR)await page.screenshot({path:process.env.STOREFRONT_EVIDENCE_DIR+'/disabled-channel-postgres-pdp.png',fullPage:true,caret:'initial'});
 const schema=await page.locator('script[type="application/ld+json"]').evaluateAll(es=>es.map(e=>JSON.parse(e.textContent)));
 await expect(schema.some(s=>s['@type']==='Product' && s.offers)).toBe(false);
 console.log('PASS real PostgreSQL disabled channel with retained price');
 for(const route of ['/products?search=SFA-005','/search?q=SFA-005']){
  await page.goto(base+route,{waitUntil:'networkidle',timeout:120000});
  const card=page.locator('article').filter({has:page.locator('a[href^="/products/audit-breaker-5"]')});
  await expect(card).toHaveCount(1);
  await expect(card.getByRole('button',{name:'Add to cart',exact:true})).toHaveCount(0);
  await expect(card.getByRole('button',{name:/Request a quote/})).toBeVisible();
  console.log('PASS disabled channel card '+route);
 }
 }finally{await browser.close()}
 if(failures.length)throw new Error('Failed rendered channel policy: '+failures.join(', '));
})().catch(e=>{console.error(e);process.exitCode=1});
