import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { createMiddleware } from "../middleware";

const anon = async () => null;
const post = (portal: "customer" | "admin", path: string, headers: Record<string, string> = {}) =>
  createMiddleware(portal, anon)(
    new NextRequest(`https://${portal}.avenick.test${path}`, {
      method: "POST",
      headers: { host: `${portal}.avenick.test`, ...headers },
    }),
  );
const FOREIGN = { origin: "https://attacker.example" };

describe("mutation origin under public prefixes", () => {
  it.each(["/api/products/cable/reviews", "/api/signals", "/api/cart", "/api/v1/auth/token", "/api/v1/checkout/quote"])(
    "refuses a foreign-origin POST to %s",
    async (path) => {
      expect((await post("customer", path, FOREIGN)).status).toBe(403);
      expect((await post("customer", path, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    },
  );

  it("admits the same origin, and native clients that send no Origin", async () => {
    const path = "/api/products/cable/reviews";
    expect((await post("customer", path, { origin: "https://customer.avenick.test" })).status).toBe(200);
    expect((await post("customer", path)).status).toBe(200);
  });

  it.each([
    ["customer", "/api/payments/webhook"],
    ["admin", "/api/integrations/inbound/ERP"],
    // NextAuth: OAuth form_post arrives with the provider's Origin.
    ["customer", "/api/auth/callback/apple"],
  ] as const)("leaves signed or NextAuth ingress alone: %s %s", async (portal, path) => {
    expect((await post(portal, path, { ...FOREIGN, "sec-fetch-site": "cross-site" })).status).toBe(200);
  });
});
