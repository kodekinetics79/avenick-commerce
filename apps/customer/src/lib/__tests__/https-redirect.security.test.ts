import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { httpsRedirect } from "@/middleware";

describe("production HTTPS enforcement", () => {
  it("permanently redirects a plain HTTP request without losing its path or query", () => {
    const response = httpsRedirect(new NextRequest("http://storefront.test/products?q=cable"), true);
    expect(response?.status).toBe(308);
    expect(response?.headers.get("location")).toBe("https://storefront.test/products?q=cable");
  });

  it("trusts the platform HTTPS forwarding marker and leaves local development alone", () => {
    const forwarded = new NextRequest("http://storefront.test/products", {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(httpsRedirect(forwarded, true)).toBeNull();
    expect(httpsRedirect(new NextRequest("http://localhost:13100"), false)).toBeNull();
    expect(httpsRedirect(new NextRequest("http://127.0.0.1:13100"), true)).toBeNull();
  });
});
