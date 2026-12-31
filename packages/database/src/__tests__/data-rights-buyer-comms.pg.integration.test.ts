// Belongs in packages/database/src/__tests__/. Fails until data-rights.ts
// (1) blanks CUSTOMER support replies on erasure and (2) exports the buyer's
// messages on threads about a company order a colleague placed.
import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { eraseUserData, exportUserData } from "../services/data-rights";
import { startBuyerThread } from "../services/messaging";
import { replyToBuyerSupportTicket } from "../services/support";

const run = integrationSuite();
const stamp = `drbc-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const userIds: string[] = [];
let subjectId = "", colleagueId = "", sellerId = "", companyId = "", categoryId = "", orderId = "", ticketId = "";

async function user(name: string, role: "SELLER_OWNER" | "COMPANY_BUYER" | "SUPER_ADMIN") {
  const row = await db.user.create({
    data: { email: `${stamp}-${name}@test.invalid`, firstName: name, lastName: "Rights", role, status: "ACTIVE" },
  });
  userIds.push(row.id);
  return row.id;
}

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  subjectId = await user("subject", "COMPANY_BUYER");
  colleagueId = await user("colleague", "COMPANY_BUYER");
  const ownerId = await user("owner", "SELLER_OWNER");
  sellerId = (await db.sellerProfile.create({
    data: { userId: ownerId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" },
  })).id;
  categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
  const productId = (await db.product.create({
    data: { sellerId, categoryId, sku: stamp, slug: stamp, nameEn: stamp, nameAr: stamp, status: "ACTIVE" },
  })).id;
  companyId = (await db.company.create({
    data: { nameEn: stamp, crNumber: `CO-${stamp}`, country: "AE", city: "Dubai", status: "ACTIVE", industry: "INDUSTRIAL_SUPPLIES", size: "MICRO" },
  })).id;
  for (const id of [subjectId, colleagueId]) {
    await db.companyMember.create({ data: { userId: id, companyId, role: "COMPANY_BUYER", isActive: true } });
  }
  orderId = (await db.order.create({
    data: {
      orderNumber: stamp, userId: colleagueId, companyId, type: "B2B", subtotal: 10, vatAmount: 0, total: 10, currency: "AED", shippingAddress: {},
      items: { create: { sellerId, productId, total: 10, sku: stamp, nameEn: "Item", nameAr: "Item", quantity: 1, unitPrice: 10, vatAmount: 0 } },
    },
  })).id;
  ticketId = (await db.supportTicket.create({
    data: { ticketNumber: stamp, userId: subjectId, subject: "Subject", description: "Description" },
  })).id;
});

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.message.deleteMany({ where: { senderId: { in: userIds } } });
  await db.messageThread.deleteMany({ where: { sellerId } });
  await db.supportTicket.deleteMany({ where: { userId: { in: userIds } } });
  await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: userIds } }] } });
  await db.notification.deleteMany({ where: { userId: { in: userIds } } });
  await db.orderItem.deleteMany({ where: { sellerId } });
  await db.order.deleteMany({ where: { userId: { in: userIds } } });
  await db.product.deleteMany({ where: { sellerId } });
  await db.category.deleteMany({ where: { id: categoryId } });
  await db.companyMember.deleteMany({ where: { userId: { in: userIds } } });
  await db.company.deleteMany({ where: { id: companyId } });
  await db.sellerProfile.deleteMany({ where: { id: sellerId } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

run("data rights over buyer communications", () => {
  it("exports what the buyer wrote on a thread about a colleague's company order", async () => {
    await startBuyerThread({ buyerId: subjectId, sellerId, orderId, body: "Colleague order question" });
    const exported = await exportUserData(subjectId, subjectId);
    expect(JSON.stringify(exported.messages)).toContain("Colleague order question");
  });

  it("blanks the buyer's own support replies on erasure and keeps staff answers", async () => {
    await replyToBuyerSupportTicket({ userId: subjectId, ticketId, body: "My phone is 0500000000" });
    await db.supportMessage.create({ data: { ticketId, authorId: colleagueId, authorRole: "PLATFORM", body: "Staff answer" } });
    await eraseUserData(subjectId, await user("admin", "SUPER_ADMIN"));
    const rows = await db.supportMessage.findMany({ where: { ticketId }, orderBy: { createdAt: "asc" }, select: { authorRole: true, body: true } });
    expect(rows).toEqual([{ authorRole: "CUSTOMER", body: "[erased]" }, { authorRole: "PLATFORM", body: "Staff answer" }]);
  });
});
