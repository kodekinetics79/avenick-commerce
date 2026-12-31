import { expect, test, type Browser, type Page } from "@playwright/test";
import { PERSONAS, storageStatePath } from "../../personas.mjs";
import { isLocalTarget, url } from "../../targets.mjs";

/**
 * Read-only coverage for the buyer and seller surfaces introduced in the
 * seller-360 release. These checks intentionally never submit a form: the
 * seeded database is shared by several certification specs, and a missing
 * ticket or stock row is reported as unexercised instead of being manufactured
 * by the browser run.
 */

const LOCAL_ONLY = "This read-only certification is restricted to local loopback portals; no remote environment is exercised.";

async function authenticatedContext(browser: Browser, persona: keyof typeof PERSONAS) {
  return browser.newContext({
    storageState: storageStatePath(persona),
    viewport: { width: 1440, height: 1000 },
  });
}

async function load(page: Page, portal: "customer" | "seller" | "admin", path: string) {
  const response = await page.goto(url(portal, path), { waitUntil: "domcontentloaded" });
  expect(response, `${portal}${path} did not produce a document response`).toBeTruthy();
  expect(response!.status(), `${portal}${path} returned HTTP ${response!.status()}`).toBe(200);
}

test.describe("buyer and seller release readiness (read-only)", () => {
  test("an individual buyer can reach the personal quote request form", async ({ browser }) => {
    test.skip(!isLocalTarget("customer"), LOCAL_ONLY);
    test.skip(!PERSONAS.buyer, "No disposable individual-buyer persona is configured.");

    const buyer = await authenticatedContext(browser, "buyer");
    try {
      const page = await buyer.newPage();
      await load(page, "customer", "/quotes/new");

      expect(new URL(page.url()).pathname).toBe("/quotes/new");
      await expect(page.getByRole("heading", { name: "Request a quote" })).toBeVisible();
      await expect(page.getByLabel("Item description")).toBeVisible();
      await expect(page.getByLabel("Quantity")).toBeVisible();
      await expect(page.getByRole("button", { name: "Request quote" })).toBeVisible();
    } finally {
      await buyer.close();
    }
  });

  test("a live company persona receives a durable account-workspace projection", async ({ browser }) => {
    test.skip(!isLocalTarget("customer"), LOCAL_ONLY);
    test.skip(!PERSONAS.companyAdmin, "No disposable company-admin persona is configured.");

    const company = await authenticatedContext(browser, "companyAdmin");
    try {
      const response = await company.request.get(url("customer", "/api/account/workspace"));
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toContain("private");
      expect(response.headers()["cache-control"]).toContain("no-store");

      const body = await response.json();
      expect(body).toMatchObject({ success: true });
      expect(["active", "pending", "info_requested", "rejected_or_suspended", "no_company"]).toContain(body.data?.state);
      if (body.data.state === "active") {
        expect(body.data.company).toEqual(expect.objectContaining({
          id: expect.any(String),
          nameEn: expect.any(String),
        }));
      }
    } finally {
      await company.close();
    }
  });

  test("a seller can open reports with recorded-currency and export controls", async ({ browser }) => {
    test.skip(!isLocalTarget("seller"), LOCAL_ONLY);
    test.skip(!PERSONAS.sellerOwner, "No disposable seller-owner persona is configured.");

    const seller = await authenticatedContext(browser, "sellerOwner");
    try {
      const page = await seller.newPage();
      await load(page, "seller", "/reports");

      expect(new URL(page.url()).pathname).toBe("/reports");
      await expect(page.getByRole("heading", { name: "Reports" })).toBeVisible();
      await expect(page.getByText("Amounts retain their recorded currency.").first()).toBeVisible();

      const exports = page.getByRole("link", { name: "Export CSV" });
      await expect(exports).toHaveCount(3);
      for (const report of ["sales", "inventory", "invoices"]) {
        const link = page.locator(`a[download="seller-${report}.csv"]`);
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute("href", /^data:text\/csv;charset=utf-8,/);
      }
    } finally {
      await seller.close();
    }
  });

  test("inventory adjustment is rendered for an owner, never for an unpermitted seller staff member", async ({ browser }) => {
    test.skip(!isLocalTarget("seller"), LOCAL_ONLY);
    test.skip(!PERSONAS.sellerOwner || !PERSONAS.sellerStaff, "Owner or non-inventory seller-staff fixture is unavailable.");

    const owner = await authenticatedContext(browser, "sellerOwner");
    const staff = await authenticatedContext(browser, "sellerStaff");
    try {
      const ownerPage = await owner.newPage();
      await load(ownerPage, "seller", "/inventory");
      expect(new URL(ownerPage.url()).pathname).toBe("/inventory");

      const ownerAdjust = ownerPage.getByRole("button", { name: "Adjust stock" });
      test.skip(
        (await ownerAdjust.count()) === 0,
        "The active seller fixture has no inventory rows, so the owner adjustment control cannot be exercised without creating stock.",
      );
      await expect(ownerAdjust.first()).toBeVisible();

      const staffPage = await staff.newPage();
      await load(staffPage, "seller", "/inventory");
      // Seed grants this staff fixture catalog-order read scope including
      // inventory VIEW; the invariant under test is the WRITE control: staff
      // without inventory.manage never sees "Adjust stock".
      expect(new URL(staffPage.url()).pathname).toBe("/inventory");
      await expect(staffPage.getByRole("button", { name: "Adjust stock" })).toHaveCount(0);
    } finally {
      await Promise.all([owner.close(), staff.close()]);
    }
  });

  test("seller and administrator can read the same recorded support reply", async ({ browser }) => {
    test.skip(!isLocalTarget("seller") || !isLocalTarget("admin"), LOCAL_ONLY);
    test.skip(!PERSONAS.sellerOwner || !PERSONAS.admin, "Seller-owner or administrator fixture is unavailable.");

    const seller = await authenticatedContext(browser, "sellerOwner");
    const admin = await authenticatedContext(browser, "admin");
    try {
      const sellerPage = await seller.newPage();
      await load(sellerPage, "seller", "/support/tickets");
      await expect(sellerPage.getByRole("heading", { name: "Support tickets" })).toBeVisible();

      const conversations = sellerPage.locator('ol[aria-label="Support conversation"]');
      test.skip(
        (await conversations.count()) === 0,
        "No seller-scoped support ticket with an existing reply is seeded; the test does not create tickets or replies.",
      );

      const conversation = conversations.first();
      const reply = conversation.locator("li").first().locator("span.whitespace-pre-wrap");
      const replyBody = (await reply.innerText()).trim();
      expect(replyBody, "The seller conversation did not render a reply body").not.toBe("");

      const sellerTicket = conversation.locator("xpath=ancestor::li[1]");
      const ticketNumber = (await sellerTicket.locator("span.u-mono").first().innerText()).trim();
      expect(ticketNumber).toMatch(/^SUP-/);

      const adminPage = await admin.newPage();
      await load(adminPage, "admin", "/support");
      const ticketLink = adminPage.locator('a[href^="/support/"]').filter({ hasText: ticketNumber }).first();
      await expect(ticketLink).toBeVisible();
      await ticketLink.click();
      await expect(adminPage).toHaveURL(new RegExp(`/support/[^/]+$`));
      await expect(adminPage.getByText("Conversation", { exact: true })).toBeVisible();
      await expect(adminPage.getByText(replyBody, { exact: true })).toBeVisible();
    } finally {
      await Promise.all([seller.close(), admin.close()]);
    }
  });
});
