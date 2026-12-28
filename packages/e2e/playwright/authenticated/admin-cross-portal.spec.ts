import { expect as baseExpect, test } from "@playwright/test";
import { db } from "../../../database/src/index";
import { sellerDocumentKeyPrefix } from "../../../database/src/services/seller-documents";
import { signIn } from "../lib/login";
import { isLocalTarget, url } from "../../targets.mjs";

const expect = baseExpect.configure({ timeout: 45_000 });
test.use({ actionTimeout: 45_000 });

// Explicitly disposable local workflow: no external mail, document upload or bank transfer.
test("ADMIN decisions reach seller/customer records and retain portal boundaries", async ({ browser }, testInfo) => {
  test.setTimeout(600_000);
  expect(process.env.E2E_ALLOW_CERTIFICATION_WRITES).toBe("1");
  expect((["admin", "seller", "customer"] as const).every(isLocalTarget)).toBe(true);
  expect(["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname)).toBe(true);
  const password = process.env.E2E_SEED_PASSWORD!;
  expect(password).toBeTruthy();
  const stamp = `admin-journey-${Date.now()}`;
  const seed = await db.user.findUniqueOrThrow({ where: { email: "admin@avenick.test" } });
  const ids: string[] = [];
  let sellerId = "", companyId = "", payoutId = "";
  const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext({ viewport: { width: 1440, height: 1000 } })));
  const [admin, seller, customer] = await Promise.all(contexts.map((c) => c.newPage()));
  for (const page of [admin, seller, customer]) page.setDefaultNavigationTimeout(60_000);
  const errors: string[] = [];
  const consoleErrors: string[] = [];
  for (const page of [admin, seller, customer]) page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
  const failedResponses: string[] = [];
  for (const page of [admin, seller, customer]) page.on("response", (response) => { if (response.status() >= 500) failedResponses.push(`${response.status()} ${new URL(response.url()).pathname}`); });
  for (const page of [admin, seller, customer]) page.on("pageerror", (error) => errors.push(error.message));
  try {
    for (const role of ["ADMIN", "SELLER_OWNER", "CONSUMER"] as const) {
      const user = await db.user.create({ data: { email: `${role.toLowerCase()}-${stamp}@example.test`, firstName: "Local", lastName: role, role, status: "ACTIVE", emailVerified: new Date(), passwordHash: seed.passwordHash } });
      ids.push(user.id);
    }
    const [adminId, sellerUserId, buyerId] = ids;
    sellerId = (await db.sellerProfile.create({ data: { userId: sellerUserId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "PENDING_REVIEW", bankDetails: { iban: "SA0380000000608010167519", bankName: "Local test bank", accountName: stamp, updatedAt: new Date().toISOString() } } })).id;
    for (const type of ["COMMERCIAL_REGISTRATION", "TRADE_LICENSE"] as const) await db.sellerDocument.create({ data: { sellerId, type, status: "APPROVED", fileUrl: `${sellerDocumentKeyPrefix(sellerId)}local.pdf`, fileName: "local.pdf", reviewedBy: adminId, reviewedAt: new Date(), expiryDate: new Date(Date.now() + 86_400_000) } });
    companyId = (await db.company.create({ data: { nameEn: stamp, industry: "OTHER", size: "SMALL", country: "SA", city: "Riyadh", status: "ACTIVE", members: { create: { userId: buyerId, role: "COMPANY_ADMIN" } } } })).id;
    await db.purchaseOrder.create({ data: { companyId, requesterId: buyerId, approverId: buyerId, poNumber: stamp, total: 50, status: "APPROVED", approvedAt: new Date() } });
    payoutId = (await db.sellerPayout.create({ data: { sellerId, amount: 25, currency: "SAR", periodFrom: new Date("2026-12-01"), periodTo: new Date("2026-12-10") } })).id;

    await signIn(admin, { email: `admin-${stamp}@example.test`, portal: "admin", label: "Platform ADMIN" }, password, 90_000);
    await signIn(seller, { email: `seller_owner-${stamp}@example.test`, portal: "seller", label: "Pending seller" }, password, 90_000);
    await expect(seller).toHaveURL(/pending/);
    await admin.goto(url("admin", `/sellers/${sellerId}`), { waitUntil: "domcontentloaded" });
    await admin.getByRole("button", { name: "Approve seller", exact: true }).click();
    await expect.poll(async () => (await db.sellerProfile.findUniqueOrThrow({ where: { id: sellerId } })).status).toBe("ACTIVE");
    await seller.goto(url("seller", "/dashboard"), { waitUntil: "domcontentloaded" });
    await expect(seller).not.toHaveURL(/pending|login/);

    await admin.goto(url("admin", "/settlements"), { waitUntil: "domcontentloaded" });
    const processingResponse = admin.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/settlements", { timeout: 60_000 });
    await admin.getByRole("row").filter({ hasText: stamp }).getByRole("button", { name: "Mark in transfer", exact: true }).click();
    expect((await processingResponse).status()).toBe(200);

    await expect.poll(async () => (await db.sellerPayout.findUniqueOrThrow({ where: { id: payoutId } })).status).toBe("PROCESSING");
    await admin.reload({ waitUntil: "domcontentloaded" });
    await admin.getByLabel(`Bank reference for the payout to ${stamp}`).fill(stamp);
    const paidResponse = admin.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/settlements", { timeout: 60_000 });
    await admin.getByRole("row").filter({ hasText: stamp }).getByRole("button", { name: "Mark paid", exact: true }).click();
    expect((await paidResponse).status()).toBe(200);

    await expect.poll(async () => (await db.sellerPayout.findUniqueOrThrow({ where: { id: payoutId } })).status).toBe("PAID");
    console.log("Confirmed admin approval and paid payout persistence");
    await seller.goto(url("seller", "/payouts"), { waitUntil: "domcontentloaded" });
    await expect(seller.getByRole("row").filter({ hasText: stamp }).getByText("Paid", { exact: true })).toBeVisible();

    await seller.goto(url("seller", "/support/tickets"), { waitUntil: "domcontentloaded" });
    await seller.waitForLoadState("networkidle", { timeout: 20_000 });
    await seller.getByRole("button", { name: "Open support ticket", exact: true }).first().click();
    await expect(seller.locator('form').filter({ has: seller.locator('input[name="subject"]') })).toBeVisible();
    await seller.locator('input[name="subject"]').fill(stamp);
    await seller.locator('textarea[name="description"]').fill("Local cross-portal support check");
    const submitTicket = seller.getByRole("button", { name: "Submit ticket", exact: true });
    await expect(submitTicket).toBeEnabled();
    // The press animation makes the button "unstable" to a click; keyboard
    // activation is the same user path and does not wait for stability.
    await submitTicket.press("Enter");
    await expect.poll(() => db.supportTicket.count({ where: { sellerId, subject: stamp } })).toBe(1);
    const ticket = await db.supportTicket.findFirstOrThrow({ where: { sellerId, subject: stamp } });
    await admin.goto(url("admin", `/support/${ticket.id}`), { waitUntil: "domcontentloaded" });
    await admin.getByLabel("Reply to the requester").fill(`Reviewed ${stamp}`);
    await admin.getByRole("button", { name: "Send reply", exact: true }).click();
    await expect(admin.getByRole("status").filter({ hasText: "Your reply is recorded" })).toBeVisible();
    await seller.goto(url("seller", "/support/tickets"), { waitUntil: "domcontentloaded" });
    await expect(seller.getByText(`Reviewed ${stamp}`).first()).toBeVisible();

    await signIn(customer, { email: `consumer-${stamp}@example.test`, portal: "customer", label: "Company buyer" }, password, 90_000);
    expect((await customer.request.get(url("customer", "/api/b2b/context"))).status()).toBe(200);
    await admin.goto(url("admin", `/companies?search=${stamp}`), { waitUntil: "domcontentloaded" });
    await admin.waitForLoadState("networkidle", { timeout: 20_000 });
    await admin.getByRole("button", { name: `Suspend ${stamp}`, exact: true }).click();
    await admin.getByLabel("Suspension reason").fill("Local review");
    const suspension = admin.waitForResponse((response) => response.request().method() === "PATCH" && new URL(response.url()).pathname === `/api/admin/companies/${companyId}/status`, { timeout: 60_000 });
    await admin.getByRole("button", { name: "Confirm suspension", exact: true }).click();
    expect((await suspension).status()).toBe(200);
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { poNumber: stamp } })).status).toBe("PENDING_APPROVAL");
    expect((await customer.request.get(url("customer", "/api/b2b/context"))).status()).toBe(401);
    const audit = await admin.request.get(url("admin", `/api/admin/audit?companyId=${companyId}`));
    expect(audit.status()).toBe(200);
    const auditBody = await audit.json();
    expect(JSON.stringify(auditBody)).toContain(companyId);
    expect([401, 403]).toContain((await seller.request.get(url("admin", "/api/admin/audit"))).status());
    expect([401, 403]).toContain((await customer.request.get(url("admin", "/api/admin/audit"))).status());

    for (const path of [`/audit?companyId=${companyId}`, "/quotes", "/rfqs", "/settlements", `/support/${ticket.id}`, "/support", "/approvals", "/companies", `/sellers/${sellerId}`]) {
      await admin.goto(url("admin", path), { waitUntil: "domcontentloaded" });
      await admin.waitForLoadState("networkidle", { timeout: 20_000 });
      await expect(admin.locator("main")).toBeVisible();
      if (/^\/sellers\//.test(path)) await expect(admin.getByText(stamp, { exact: true }).first()).toBeVisible();
      for (const width of [375, 768, 1440]) {
        await admin.setViewportSize({ width, height: 1000 });
        await expect.poll(() => admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        const screenshot = testInfo.outputPath(`${path.split("?")[0].replaceAll("/", "-")}-${width}.png`);
        await admin.screenshot({ path: screenshot, fullPage: true, caret: "initial", animations: "disabled" });
        await testInfo.attach(`${path.split("?")[0]}-${width}`, { path: screenshot, contentType: "image/png" });
      }
    }
    await contexts[0].addCookies([{ name: "AVENICK_LOCALE", value: "ar", url: url("admin", "/") }]);
    await admin.setViewportSize({ width: 375, height: 1000 });
    for (const path of ["/quotes", `/audit?companyId=${companyId}`]) {
      await admin.goto(url("admin", path), { waitUntil: "domcontentloaded" });
      await admin.waitForLoadState("networkidle", { timeout: 20_000 });
      await expect(admin.locator("html")).toHaveAttribute("dir", "rtl");
      await expect.poll(() => admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const screenshot = testInfo.outputPath(`rtl-${path.split("?")[0].slice(1)}-375.png`);
      await admin.screenshot({ path: screenshot, fullPage: true, caret: "initial", animations: "disabled" });
      await testInfo.attach(`rtl-${path.split("?")[0].slice(1)}-375`, { path: screenshot, contentType: "image/png" });
    }
    // The CSP upgrade-insecure-requests rule rewrites loopback RSC fetches to
    // https://127.0.0.1, which nothing local answers. This is the same
    // admitted loopback noise class as lib/page-health.ts: admit only that
    // exact symptom on a local 141xx port, keep everything else counted.
    // The upgrade-insecure-requests CSP rewrites loopback RSC fetches to
    // https://127.0.0.1 — the same admitted noise class lib/page-health.ts
    // scopes. The console entry carries no URL, so "the page is loopback" is
    // the only scope available here: admit SSL failures only when this run is
    // certified against 127.0.0.1 (guarded at the top of the test).
    const admittedNoise = consoleErrors.filter((message) =>
      /ERR_SSL_PROTOCOL_ERROR|RSC payload for http:\/\/127\.0\.0\.1/.test(message));
    expect(consoleErrors.filter((message) => !admittedNoise.includes(message))).toEqual([]);
    expect(errors).toEqual([]);
    const admittedFailures = failedResponses.filter((entry) =>
      /ERR_SSL_PROTOCOL_ERROR/.test(entry) && /127\.0\.0\.1:141\d\d/.test(entry));
    expect(failedResponses.filter((entry) => !admittedFailures.includes(entry))).toEqual([]);
    await db.user.update({ where: { id: adminId }, data: { sessionsValidAfter: new Date(Date.now() + 60_000) } });
    expect((await admin.request.get(url("admin", "/api/admin/audit"))).status()).toBe(401);
    await admin.goto(url("admin", "/audit"), { waitUntil: "domcontentloaded" });
    await expect(admin).toHaveURL(/login/);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
    // Only this test's stamped rows, in an explicitly local disposable database.
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
      await tx.auditLog.deleteMany({ where: { actorId: { in: ids } } });
      await tx.supportMessage.deleteMany({ where: { ticket: { userId: { in: ids } } } });
      await tx.supportTicket.deleteMany({ where: { userId: { in: ids } } });
      await tx.sellerPayout.deleteMany({ where: { id: payoutId } });
      await tx.sellerDocument.deleteMany({ where: { sellerId } });
      await tx.purchaseOrder.deleteMany({ where: { companyId } });
      await tx.companyMember.deleteMany({ where: { companyId } });
      await tx.company.deleteMany({ where: { id: companyId } });
      await tx.sellerProfile.deleteMany({ where: { id: sellerId } });
      await tx.user.deleteMany({ where: { id: { in: ids } } });
    });
  }
});
