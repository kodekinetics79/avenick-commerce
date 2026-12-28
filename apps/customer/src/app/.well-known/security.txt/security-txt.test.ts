import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

describe("security.txt", () => {
  it("publishes a standards-shaped contact without exposing a secret", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPPORT_EMAIL", "security@example.test");
    vi.stubEnv("NEXT_PUBLIC_CUSTOMER_PORTAL_URL", "https://shop.example.test");
    const response = await GET();
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).toContain("Contact: mailto:security@example.test");
    expect(body).toContain("Canonical: https://shop.example.test/.well-known/security.txt");
    expect(body).toMatch(/Expires: \d{4}-\d{2}-\d{2}T/);
  });

  it("keeps a valid reporting route when no support mailbox is configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPPORT_EMAIL", "");
    vi.stubEnv("NEXT_PUBLIC_CUSTOMER_PORTAL_URL", "https://shop.example.test");
    const response = await GET();
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).toContain("Contact: https://shop.example.test/support");
    expect(body).toMatch(/Expires: \d{4}-\d{2}-\d{2}T/);
  });
});
