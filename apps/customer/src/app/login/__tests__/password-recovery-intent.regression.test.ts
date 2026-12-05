import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

describe("password recovery preserves the selected destination", () => {
  it("carries the validated login destination into the reset request", () => {
    const login = read("../login-form.tsx");
    const forgot = read("../../auth/forgot-password/forgot-form.tsx");

    expect(login).toContain("callbackUrl=${encodeURIComponent(effectiveCallbackUrl)}");
    expect(forgot).toContain("returnTo: returnTo || undefined");
  });

  it("places the safe destination on the email link and the completed reset action", () => {
    const request = read("../../api/auth/password-reset/request/route.ts");
    const resetPage = read("../../auth/reset-password/page.tsx");
    const resetForm = read("../../auth/reset-password/reset-form.tsx");

    expect(request).toContain("safeReturnTo(parsed.data.returnTo");
    expect(request).toContain("&returnTo=${encodeURIComponent(returnTo)}");
    expect(resetPage).toContain("safeReturnTo(rawReturnTo");
    expect(resetForm).toContain("href={customerSignInHref}");
  });
});
