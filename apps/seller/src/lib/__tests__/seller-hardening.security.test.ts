import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { draftPermissionForKind } from "../ai-draft-policy";
import { sellerDashboardProfile } from "../seller-dashboard-profile";

const repoRoot = resolve(__dirname, "../../../../..");
const source = (path: string) => readFileSync(join(repoRoot, path), "utf8");

describe("seller hardening boundaries", () => {
  it("keeps payout-bank changes owner-only at the page, action, and durable transaction", () => {
    const page = source("apps/seller/src/app/settings/page.tsx");
    const action = source("apps/seller/src/app/settings/actions.ts");
    const service = source("packages/database/src/services/seller-settings.ts");

    expect(page).toContain("const canManagePayout = userId === seller.userId");
    expect(page).toContain("{canManagePayout && (");
    expect(action).toContain("if (!actor.isOwner)");
    expect(service).toContain('actor.role === "SELLER_OWNER"');
    expect(service).toContain("actor.sellerProfile?.id === sellerId");
    expect(service).toContain("sellerCanChangeBankDetails(actor, input.sellerId)");
  });

  it("returns an explicit safe dashboard seller DTO instead of the ORM row", () => {
    const route = source("apps/seller/src/app/api/seller/dashboard/route.ts");
    const policy = source("apps/seller/src/lib/seller-dashboard-profile.ts");

    expect(route).not.toContain("seller: ctx.seller");
    expect(route).toContain("seller: sellerDashboardProfile(ctx.seller)");
    expect(policy).not.toContain("bankDetails");
    expect(policy).toContain("businessNameEn: seller.businessNameEn");
    const persistedSeller = {
      id: "seller-1",
      businessNameEn: "Supplier",
      businessNameAr: null,
      tier: "STANDARD",
      status: "ACTIVE",
      bankDetails: { ibanCiphertext: "must-not-leak" },
      crNumber: "private-registration",
    };
    expect(sellerDashboardProfile(persistedSeller)).toEqual({
      id: "seller-1",
      businessNameEn: "Supplier",
      businessNameAr: null,
      tier: "STANDARD",
      status: "ACTIVE",
    });
  });

  it("requires a live seller context and the capability mapped to the requested AI draft", () => {
    const route = source("apps/seller/src/app/api/ai/draft/route.ts");
    const policy = source("apps/seller/src/lib/ai-draft-policy.ts");

    expect(route).toContain("await getServerSellerContext()");
    expect(route).toContain("draftPermissionForKind(body.kind)");
    expect(route).toContain("sellerHasPermission(context, requiredPermission)");
    expect(policy).toContain('listing: "catalog.manage"');
    expect(policy).toContain('rfq: "quotes.submit"');
    expect(draftPermissionForKind("listing")).toBe("catalog.manage");
    expect(draftPermissionForKind("rfq")).toBe("quotes.submit");
  });

  it("does not render fulfilment mutation controls for view-only staff", () => {
    const ordersPage = source("apps/seller/src/app/orders/page.tsx");
    const ordersTable = source("apps/seller/src/components/orders-table.tsx");
    const shipments = source("apps/seller/src/app/shipments/page.tsx");
    const returns = source("apps/seller/src/app/returns/page.tsx");

    expect(ordersPage).toContain("canFulfill={canFulfill}");
    expect(ordersTable).toContain("canFulfill: boolean");
    expect(ordersTable).toContain("canFulfill && (");
    expect(shipments).toContain("canManage && canAdvance && nextTarget");
    expect(shipments).toContain('permissions.includes("shipments.manage")');
    expect(returns).toContain('canManage && r.status === "REQUESTED"');
  });

  it("answers duplicate phone and email registrations with the same neutral response", () => {
    const route = source("apps/seller/src/app/api/auth/register/seller/route.ts");
    const phoneBranch = route.slice(route.indexOf('case "phone":'), route.indexOf("default:", route.indexOf('case "phone":')));

    expect(phoneBranch).toContain("return NextResponse.json(APPLICATION_RECEIVED)");
    expect(phoneBranch).not.toContain("409");
    expect(phoneBranch).not.toContain('field: "phone"');
  });
});
