import { db, type OrderStatus } from "../../index";

/** Disposable rows for the customer export and partial-return regressions. */
export async function customerBoundaryFixture() {
  const stamp = `customer-boundary-${crypto.randomUUID()}`;
  const users = await Promise.all(["buyer", "colleague", "seller", "seller2", "admin"].map((label) => db.user.create({
    data: { email: `${stamp}-${label}@example.test`, firstName: label, lastName: stamp,
      role: label.startsWith("seller") ? "SELLER_OWNER" : label === "admin" ? "ADMIN" : "CONSUMER", status: "ACTIVE" },
  })));
  const [buyer, colleague, owner, otherOwner, admin] = users;
  const companies = await Promise.all(["current", "other"].map((label) => db.company.create({
    data: { nameEn: `${stamp}-${label}`, crNumber: `${stamp}-${label}`, industry: "MANUFACTURING", size: "SMALL", country: "AE", city: "Dubai", status: "ACTIVE" },
  })));
  await db.companyMember.createMany({ data: [buyer!, colleague!].map((user) => ({
    userId: user.id, companyId: companies[0]!.id, role: "COMPANY_BUYER", isActive: true,
  })) });
  const sellers = await Promise.all([owner!, otherOwner!].map((user, i) => db.sellerProfile.create({
    data: { userId: user.id, businessNameEn: `${stamp}-${i}`, crNumber: `${stamp}-${i}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" },
  })));
  const category = await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } });
  const products = await Promise.all(sellers.map((seller, i) => db.product.create({
    data: { sellerId: seller.id, categoryId: category.id, sku: `${stamp}-${i}`, slug: `${stamp}-${i}`, nameEn: stamp, nameAr: stamp, status: "ACTIVE" },
  })));
  const orderIds: string[] = [];
  let sequence = 0;
  async function order(options: { userId?: string; companyId?: string; lines?: Array<{ seller?: number; quantity?: number; status?: OrderStatus }> } = {}) {
    const lines = options.lines ?? [{}];
    const quantity = lines.reduce((sum, line) => sum + (line.quantity ?? 5), 0);
    const result = await db.order.create({ data: {
      orderNumber: `${stamp}-${sequence++}`, userId: options.userId ?? buyer!.id,
      type: options.companyId ? "B2B" : "B2C", companyId: options.companyId,
      status: "DELIVERED", paymentStatus: "PAID", currency: "AED",
      subtotal: quantity * 100, vatAmount: quantity * 5, total: quantity * 105,
      shippingAddress: { contact: options.userId === colleague!.id ? colleague!.email : buyer!.email },
      items: { create: lines.map((line) => ({
        productId: products[line.seller ?? 0]!.id, sellerId: sellers[line.seller ?? 0]!.id,
        sku: stamp, nameEn: stamp, nameAr: stamp, quantity: line.quantity ?? 5, unitPrice: 100,
        vatAmount: (line.quantity ?? 5) * 5, total: (line.quantity ?? 5) * 105, status: line.status ?? "DELIVERED",
      })) },
    }, include: { items: true } });
    orderIds.push(result.id);
    return result;
  }
  async function cleanup() {
    await db.auditLog.deleteMany({ where: { actorId: { in: users.map((user) => user.id) } } });
    await db.sellerFinancialAdjustment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.product.deleteMany({ where: { id: { in: products.map((product) => product.id) } } });
    await db.category.delete({ where: { id: category.id } });
    await db.sellerProfile.deleteMany({ where: { id: { in: sellers.map((seller) => seller.id) } } });
    await db.companyMember.deleteMany({ where: { userId: { in: users.map((user) => user.id) } } });
    await db.company.deleteMany({ where: { id: { in: companies.map((company) => company.id) } } });
    await db.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
  }
  return { buyer: buyer!, colleague: colleague!, owner: owner!, admin: admin!, companies, sellers, order, cleanup };
}
