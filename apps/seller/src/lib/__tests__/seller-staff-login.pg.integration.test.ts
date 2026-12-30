import { NextRequest } from "next/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db, inviteSellerStaff, removeSellerStaff } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
import { verifyCredentials } from "@avenick/auth/credentials";
import { createMiddleware } from "@avenick/auth/middleware";

// Only the browser session and the navigation side effects are substituted: the
// account, membership and permission reads are the portal's own.
const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

import { acceptInviteAction } from "@/app/invite/actions";
import { getServerSellerContext } from "../seller-server";
import { getSellerAccountState, requireSellerPermission, requireSellerSession } from "../auth";
import { sellerLandingRoute } from "../seller-home";

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

const run = integrationSuite();
const stamp = `staff-login-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const email = `member-${stamp}@example.test`;
const PASSWORD = "Staff-Passw0rd";
let ownerId = "";
let sellerId = "";

run("a SELLER_STAFF member in the seller portal", () => {
  beforeAll(async () => {
    const owner = await db.user.create({
      data: { email: `owner-${stamp}@example.test`, firstName: "Store", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" },
    });
    ownerId = owner.id;
    const seller = await db.sellerProfile.create({
      data: { userId: ownerId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" },
    });
    sellerId = seller.id;
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { sellerId } });
    await db.sellerProfile.deleteMany({ where: { id: sellerId } });
    await db.user.deleteMany({ where: { email: { endsWith: `${stamp}@example.test` } } });
  });

  it("accepts the invitation, signs in, works within its permissions and loses access when removed", async () => {
    const { token } = await inviteSellerStaff({ sellerId, actorId: ownerId, email, permissions: ["orders.view"] });

    const weak = { token, firstName: "New", lastName: "Staff", password: "short", language: "EN", acceptTerms: true };
    expect(await acceptInviteAction(weak)).toMatchObject({ ok: false });
    expect(await acceptInviteAction({ ...weak, password: PASSWORD, acceptTerms: false })).toMatchObject({ ok: false });
    expect(await acceptInviteAction({ ...weak, password: PASSWORD })).toEqual({ ok: true });

    const user = await verifyCredentials({ email, password: PASSWORD });
    expect(user).toMatchObject({ role: "SELLER_STAFF" });

    const session = { user: { id: user!.id, role: user!.role }, authAt: Math.floor(Date.now() / 1000) };
    mocks.auth.mockResolvedValue(session);

    const middleware = createMiddleware("seller", async () => session as never);
    const passed = await middleware(new NextRequest("http://localhost:13101/orders"));
    expect(passed.headers.get("x-middleware-next")).toBe("1");

    const context = await requireSellerSession();
    expect(context.seller.id).toBe(sellerId);
    expect(sellerLandingRoute(context.membership.permissions)).toBe("/orders");
    await expect(requireSellerPermission("orders.view")).resolves.toBeTruthy();
    await expect(requireSellerPermission("finance.view")).rejects.toThrow("redirect:/forbidden");
    expect(await getServerSellerContext()).toMatchObject({ sellerId, userId: user!.id });
    expect(await getSellerAccountState()).toMatchObject({ seller: { id: sellerId } });

    const { id: membershipId } = await db.sellerMembership.findUniqueOrThrow({ where: { userId: user!.id } });
    session.authAt -= 5;
    await removeSellerStaff({ sellerId, actorId: ownerId, membershipId });
    await expect(requireSellerSession()).rejects.toThrow("redirect:/login");
    expect(await getServerSellerContext()).toBeNull();
  });

  it("serves the invitation page to a visitor with no session", async () => {
    const middleware = createMiddleware("seller", async () => null);
    const response = await middleware(new NextRequest("http://localhost:13101/invite?token=abc"));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});
