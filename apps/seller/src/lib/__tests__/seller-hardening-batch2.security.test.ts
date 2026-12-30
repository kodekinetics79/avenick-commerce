import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(__dirname, "../../../../..");
const source = (path: string) => readFileSync(join(repoRoot, path), "utf8");

describe("seller hardening batch 2", () => {
  it("requires the saved-view entity capability at the action and transaction boundaries", async () => {
    const actions = source("apps/seller/src/app/saved-views/actions.ts");
    const policy = await import("../saved-view-policy");

    expect(policy.savedViewPermissionForEntity("orders")).toBe("orders.view");
    expect(policy.savedViewPermissionForEntity("products")).toBe("catalog.view");
    expect(actions).toContain("requireSellerActionPermission(permission)");
    expect(actions).toContain("requireCurrentSellerActor(tx, userId, seller.id, permission)");
    expect(actions).toContain("savedViewPermissionForEntity(view.entity)");
  });

  it("shows seller support tickets by seller organization, not by employee login", async () => {
    const page = source("apps/seller/src/app/support/tickets/page.tsx");
    const service = source("packages/database/src/services/support.ts");

    expect(page).toContain("listSellerSupportTickets(seller.id");
    expect(page).not.toContain("where: { userId }");
    expect(service).toContain("const where = { sellerId, id: { notIn: await listWithheldSupportTicketIds({ sellerId }) } };");
    expect(service).toContain('requireCurrentSellerActor(tx, input.actorId, input.sellerId, "support.manage")');
    expect(service).toContain("items: { some: { sellerId: input.sellerId } }");
  });

  it("redirects expected page permission denials to a non-sensitive forbidden state", () => {
    const auth = source("apps/seller/src/lib/auth.ts");
    const forbidden = source("apps/seller/src/app/forbidden/page.tsx");

    expect(auth).toContain("requireSellerActionPermission");
    expect(auth).toContain('redirect("/forbidden")');
    expect(forbidden).toContain("requireSellerSession()");
    expect(forbidden).not.toContain("permission:");
  });

  it("focuses the first invalid registration field and falls back to the error summary", () => {
    const form = source("apps/seller/src/app/register/register-form.tsx");

    expect(form).toContain("focusFirstInvalid(Object.keys(next))");
    expect(form).toContain("formRef.current?.querySelector<HTMLElement>");
    expect(form).toContain("errorRef.current?.focus()");
    expect(form).toContain("tabIndex={-1}");
  });

  it("provides one stable accessible route loading state", () => {
    const loading = source("apps/seller/src/app/loading.tsx");

    expect(loading).toContain('role="status"');
    expect(loading).toContain('aria-live="polite"');
    expect(loading).toContain("aria-busy");
    expect(loading).toContain("animate-pulse");
  });
});
