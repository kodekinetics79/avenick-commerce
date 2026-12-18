import { expect, test } from "@playwright/test";
import { PERSONAS, SEED_PASSWORD } from "../../personas.mjs";
import { url } from "../../targets.mjs";
import { signIn } from "../lib/login";

test("signed-in seller can load quote history and submission inbox", async ({ page }) => {
  test.setTimeout(120_000);
  const target = new URL(process.env.DATABASE_URL || "postgresql://invalid");
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname) || process.env.E2E_PERSONA_SET !== "seed") {
    throw new Error("Quote smoke test requires local seeded test data");
  }
  await signIn(page, PERSONAS.sellerOwner, SEED_PASSWORD);
  for (const path of ["/quotes", "/quotes/submit"]) {
    await page.goto(url("seller", path), { waitUntil: "networkidle", timeout: 60_000 });
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { name: "We couldn't load this quote page" })).toHaveCount(0);
    if (path === "/quotes") await expect(page.getByRole("heading", { name: "Quote history" })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Choose a request to quote" })).toBeVisible();
});
