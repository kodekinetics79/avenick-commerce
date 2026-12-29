import { expect, test } from "@playwright/test";
import { signIn } from "./lib/login";
import { isLocalTarget } from "../targets.mjs";

const ADMIN = "http://localhost:13102";
const CUSTOMER = "http://localhost:13100";

test("admin creates a buyer company and its owner completes the profile", async ({ browser }) => {
  expect(process.env.E2E_ALLOW_CERTIFICATION_WRITES, "Refusing a write journey without E2E_ALLOW_CERTIFICATION_WRITES=1").toBe("1");
  expect(
    (["customer", "admin"] as const).every((portal) => isLocalTarget(portal)),
    "Write journeys are restricted to disposable loopback environments",
  ).toBe(true);
  const database = new URL(process.env.DATABASE_URL || "postgresql://invalid");
  expect(["localhost", "127.0.0.1", "[::1]"]).toContain(database.hostname);
  const password = process.env.E2E_SEED_PASSWORD!;
  expect(password, "E2E_SEED_PASSWORD is required").toBeTruthy();
  const stamp = Date.now();
  const companyName = `Demo Ready ${stamp}`;
  const ownerEmail = `demo-owner-${stamp}@avenick.test`;

  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signIn(admin, { email: "admin@avenick.test", portal: "admin", label: "Platform admin" }, password);
  await admin.goto(`${ADMIN}/companies`);
  await admin.getByText("Add company", { exact: true }).click();
  const create = admin.locator("#add-company form");
  await create.locator('[name="companyName"]').fill(companyName);
  await create.locator('[name="ownerFirstName"]').fill("Demo");
  await create.locator('[name="ownerLastName"]').fill("Owner");
  await create.locator('[name="ownerEmail"]').fill(ownerEmail);
  await create.locator('[name="city"]').fill("Dubai");
  await create.getByRole("button", { name: "Create company & onboarding link" }).click();
  await expect(create.getByText(`${companyName} was created.`)).toBeVisible();
  const inviteUrl = await create.getByLabel("Company owner onboarding link").inputValue();
  expect(inviteUrl).toContain("/auth/accept-invite?token=");

  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await owner.goto(inviteUrl);
  await owner.locator("#invite-password").fill(password);
  await owner.locator("#invite-confirm").fill(password);
  await owner.getByRole("checkbox", { name: /Terms of Service/ }).check();
  await owner.locator('form:has(#invite-password) button[type="submit"]').click();
  await owner.locator("#main-content").getByRole("link", { name: "Sign in" }).click();
  await owner.waitForURL(/\/login/);
  await signIn(owner, { email: ownerEmail, portal: "customer", label: "New company owner" }, password);
  await owner.goto(`${CUSTOMER}/b2b/register`);
  await expect(owner.getByRole("link", { name: "Complete company profile" })).toBeVisible();
  await owner.getByRole("link", { name: "Complete company profile" }).click();

  const complete = owner.locator('form:has([name="crNumber"])');
  await complete.locator('[name="crNumber"]').fill(`CR-${stamp}`);
  await complete.locator('[name="vatNumber"]').fill(`VAT-${stamp}`);
  await complete.locator('[name="industry"]').selectOption("INDUSTRIAL_SUPPLIES");
  await complete.locator('[name="size"]').selectOption("MEDIUM");
  await complete.getByRole("button", { name: "Submit for verification" }).click();
  await owner.waitForURL(/\/b2b\/register/);
  await expect(owner.getByText("Verification in review", { exact: true })).toBeVisible();

  await admin.goto(`${ADMIN}/companies?search=${encodeURIComponent(companyName)}`);
  const row = admin.locator("tbody tr").filter({ hasText: companyName });
  await expect(row).toContainText("Pending verification");

  await ownerContext.close();
  await adminContext.close();
});
