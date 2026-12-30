import { beforeAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db, listSellerSupportTickets, replyToSellerSupportTicket } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), admin: vi.fn() }));
// The ticket is filed and answered through the customer and admin apps' real code.
// The paths are variables so this app's typecheck does not compile the other apps under its own "@" alias.
const other = vi.hoisted(() => ({
  b2bAccess: "../../../../../customer/src/lib/b2b-access",
  orderAccess: "../../../../../customer/src/lib/order-access",
  route: "../../../../../customer/src/app/api/support/route",
  adminActions: "../../../../../admin/src/app/support/actions",
}));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/b2b-access", () => import(/* @vite-ignore */ other.b2bAccess));
vi.mock("@/lib/order-access", () => import(/* @vite-ignore */ other.orderAccess));
vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.admin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

let GET: () => Promise<Response>;
let POST: (request: NextRequest) => Promise<Response>;
let replyToSupportTicket: (ticketId: string, form: FormData) => Promise<unknown>;

const run = integrationSuite();
const stamp = `support-vis-${Date.now()}`;
const email = (tag: string) => `${stamp}-${tag}@example.test`;
const phone = `+9665${String(Date.now()).slice(-8)}`;

run("who sees a buyer's order ticket", () => {
  let buyerId = "", adminId = "";
  let a = { sellerId: "", ownerId: "" }, b = { sellerId: "", ownerId: "" };

  beforeAll(async () => {
    ({ GET, POST } = await import(/* @vite-ignore */ other.route));
    ({ replyToSupportTicket } = await import(/* @vite-ignore */ other.adminActions));
    const mk = (tag: string, role: "CONSUMER" | "SELLER_OWNER" | "ADMIN", extra: object = {}) =>
      db.user.create({ data: { email: email(tag), firstName: "Support", lastName: tag, role, status: "ACTIVE", ...extra } });
    buyerId = (await mk("buyer", "CONSUMER", { phone })).id;
    adminId = (await mk("admin", "ADMIN")).id;
    const category = await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } });
    const mkSeller = async (tag: string) => {
      const owner = await mk(tag, "SELLER_OWNER");
      const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: `${stamp}-${tag}`, crNumber: `${stamp}-${tag}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
      const product = await db.product.create({ data: { sellerId: seller.id, categoryId: category.id, sku: `${stamp}-${tag}`, slug: `${stamp}-${tag}`, nameEn: tag, nameAr: tag } });
      return { sellerId: seller.id, ownerId: owner.id, productId: product.id };
    };
    const first = await mkSeller("seller-a");
    const second = await mkSeller("seller-b");
    a = first; b = second;
    const line = (s: typeof first) => ({ productId: s.productId, sellerId: s.sellerId, sku: stamp, nameEn: stamp, nameAr: stamp, quantity: 1, unitPrice: 100, vatAmount: 5, total: 105, status: "DELIVERED" as const });
    const mkOrder = (orderNumber: string, lines: Array<typeof first>) =>
      db.order.create({ data: { userId: buyerId, orderNumber, type: "B2C", status: "DELIVERED", subtotal: 100, vatAmount: 5, total: 105, shippingAddress: {}, items: { create: lines.map(line) } } });
    await mkOrder(`${stamp}-one`, [first]);
    await mkOrder(`${stamp}-two`, [first, second]);
  });

  async function file(orderRef: string, description: string) {
    mocks.auth.mockResolvedValue({ user: { id: buyerId } });
    const response = await POST(new NextRequest("http://localhost/api/support", { method: "POST", body: JSON.stringify({ subject: `Subject ${description}`, description, orderRef }) }));
    expect(response.status).toBe(200);
    return response.json();
  }
  async function adminReply(ticketId: string, body: string) {
    mocks.admin.mockResolvedValue({ userId: adminId });
    const form = new FormData();
    form.set("body", body);
    await replyToSupportTicket(ticketId, form);
  }
  async function buyerView(ticketId: string) {
    mocks.auth.mockResolvedValue({ user: { id: buyerId } });
    const body = await (await GET()).json();
    return body.data.find((t: { id: string }) => t.id === ticketId);
  }

  it("shows a single-supplier order ticket to that supplier without the buyer's email or phone", async () => {
    const created = await file(`${stamp}-one`, "BUYER-SINGLE-TEXT");
    expect(created.data.visibility).toBe("SUPPLIER");
    expect(created.data.sellerId).toBe(a.sellerId);
    await adminReply(created.data.id, "ADMIN-REPLY-SINGLE");
    await replyToSellerSupportTicket({ sellerId: a.sellerId, actorId: a.ownerId, ticketId: created.data.id, body: "SELLER-REPLY-SINGLE" });

    const list = await listSellerSupportTickets(a.sellerId);
    const seen = JSON.stringify(list);
    expect(seen).toContain("BUYER-SINGLE-TEXT");
    expect(seen).toContain("ADMIN-REPLY-SINGLE");
    expect({ email: seen.includes(email("buyer")), adminEmail: seen.includes(email("admin")), phone: seen.includes(phone) })
      .toEqual({ email: false, adminEmail: false, phone: false });
    expect(list.tickets.find((t) => t.id === created.data.id)).toMatchObject({ fromBuyer: true });
    expect(JSON.stringify(await listSellerSupportTickets(b.sellerId))).not.toContain("BUYER-SINGLE-TEXT");

    const buyer = await buyerView(created.data.id);
    expect(buyer.visibility).toBe("SUPPLIER");
    expect(buyer.replies.map((r: { body: string }) => r.body)).toEqual(["ADMIN-REPLY-SINGLE", "SELLER-REPLY-SINGLE"]);
    expect(buyer.replies.every((r: object) => !("authorId" in r))).toBe(true);
  });

  it("keeps a ticket about a multi-supplier order with the platform team only", async () => {
    const created = await file(`${stamp}-two`, "BUYER-MULTI-TEXT");
    expect(created.data.visibility).toBe("MULTIPLE_SUPPLIERS");
    expect(created.data.sellerId).toBeNull();
    for (const sellerId of [a.sellerId, b.sellerId]) {
      expect(JSON.stringify(await listSellerSupportTickets(sellerId))).not.toContain("BUYER-MULTI-TEXT");
    }
    expect((await buyerView(created.data.id)).visibility).toBe("PLATFORM_ONLY");
  });

  it("hides and locks a buyer ticket that was already attached to one supplier of a multi-supplier order", async () => {
    const legacy = await db.supportTicket.create({ data: { ticketNumber: `${stamp}-legacy`, userId: buyerId, sellerId: a.sellerId, orderRef: `${stamp}-two`, subject: "Old", description: "BUYER-LEGACY-TEXT" } });
    const before = await db.supportTicket.count({ where: { sellerId: a.sellerId } });

    const list = await listSellerSupportTickets(a.sellerId);
    expect(JSON.stringify(list)).not.toContain("BUYER-LEGACY-TEXT");
    expect(list.total).toBe(before - 1);
    await expect(replyToSellerSupportTicket({ sellerId: a.sellerId, actorId: a.ownerId, ticketId: legacy.id, body: "SELLER-INTO-LEGACY" }))
      .rejects.toThrow("Support ticket not found");
    expect(await db.supportMessage.count({ where: { ticketId: legacy.id } })).toBe(0);
    expect((await buyerView(legacy.id)).visibility).toBe("PLATFORM_ONLY");
  });

  it("keeps a supplier's own ticket about a multi-supplier order in that supplier's list", async () => {
    const own = await db.supportTicket.create({
      data: { ticketNumber: `${stamp}-own`, userId: a.ownerId, sellerId: a.sellerId, orderRef: `${stamp}-two`, subject: "Own", description: "SELLER-OWN-TEXT", replies: { create: { authorId: a.ownerId, authorRole: "SELLER", body: "SELLER-OWN-TEXT" } } },
    });
    const list = await listSellerSupportTickets(a.sellerId);
    expect(list.tickets.find((t) => t.id === own.id)).toMatchObject({ fromBuyer: false });
  });
});
