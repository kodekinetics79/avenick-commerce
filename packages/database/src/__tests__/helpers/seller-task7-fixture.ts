import { db, type Currency, type OrderStatus, type PaymentStatus } from "../../index";

/** Isolated rows shared by the Task 7 PostgreSQL service and server-page tests. */
export async function sellerTask7Fixture() {
  const stamp = `task7-${crypto.randomUUID()}`;
  const owner = await db.user.create({
    data: {
      email: `${stamp}@example.test`,
      firstName: "Audit",
      lastName: "Owner",
      role: "SELLER_OWNER",
      status: "ACTIVE",
    },
  });
  const seller = await db.sellerProfile.create({
    data: {
      userId: owner.id,
      businessNameEn: stamp,
      crNumber: stamp,
      type: "DISTRIBUTOR",
      country: "AE",
      city: "Dubai",
      status: "ACTIVE",
    },
  });
  const category = await db.category.create({
    data: { slug: stamp, nameEn: stamp, nameAr: stamp },
  });
  const warehouse = await db.warehouse.create({
    data: { sellerId: seller.id, nameEn: stamp, type: "SELLER", country: "AE", city: "Dubai" },
  });
  const location = await db.inventoryLocation.create({
    data: { warehouseId: warehouse.id, code: "MAIN" },
  });
  let sequence = 0;
  const product = async (
    options: {
      archived?: boolean;
      qty?: number;
      reserved?: number;
      reorder?: number;
      name?: string;
    } = {},
  ) => {
    const sku = `${stamp}-${sequence++}`;
    return db.product.create({
      data: {
        sellerId: seller.id,
        categoryId: category.id,
        sku,
        slug: sku,
        nameEn: options.name ?? sku,
        nameAr: sku,
        status: "ACTIVE",
        deletedAt: options.archived ? new Date() : null,
        ...(options.qty === undefined
          ? {}
          : {
              inventory: {
                create: {
                  locationId: location.id,
                  qty: options.qty,
                  reservedQty: options.reserved ?? 0,
                  reorderPoint: options.reorder ?? 5,
                },
              },
            }),
      },
    });
  };
  const order = async (
    productId: string,
    options: {
      currency?: Currency;
      total?: number;
      quantity?: number;
      status?: OrderStatus;
      lineStatus?: OrderStatus;
      paymentStatus?: PaymentStatus;
      at?: Date;
    } = {},
  ) => {
    const total = options.total ?? 105;
    return db.order.create({
      data: {
        userId: owner.id,
        orderNumber: `${stamp}-${sequence++}`,
        type: "B2C",
        shippingAddress: {},
        status: options.status ?? "CONFIRMED",
        paymentStatus: options.paymentStatus ?? "PAID",
        currency: options.currency ?? "AED",
        subtotal: total,
        vatAmount: 0,
        total,
        createdAt: options.at,
        items: {
          create: {
            sellerId: seller.id,
            productId,
            sku: stamp,
            nameEn: stamp,
            nameAr: stamp,
            quantity: options.quantity ?? 1,
            unitPrice: total / (options.quantity ?? 1),
            vatAmount: 0,
            total,
            status: options.lineStatus ?? "PROCESSING",
            createdAt: options.at,
          },
        },
      },
      include: { items: true },
    });
  };
  const payout = (
    currency: Currency,
    amount: number,
    status: "PENDING" | "PROCESSING" | "PAID" | "FAILED" = "PENDING",
  ) =>
    db.sellerPayout.create({
      data: {
        sellerId: seller.id,
        currency,
        amount,
        status,
        periodFrom: new Date(),
        periodTo: new Date(),
      },
    });
  const cleanup = async () => {
    await db.auditLog.deleteMany({
      where: { OR: [{ sellerId: seller.id }, { actorId: owner.id }] },
    });
    // Submitted quote history is immutable. Disable triggers only for this
    // transaction-local cleanup of this fixture in the disposable test DB.
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
      await tx.rFQQuote.deleteMany({ where: { sellerId: seller.id } });
    });
    await db.rFQSupplierInvitation.deleteMany({ where: { sellerId: seller.id } });
    await db.rFQRequest.deleteMany({ where: { buyerId: owner.id } });
    await db.sellerDocument.deleteMany({ where: { sellerId: seller.id } });
    await db.taxInvoice.deleteMany({ where: { sellerId: seller.id } });
    await db.sellerPayout.deleteMany({ where: { sellerId: seller.id } });
    await db.commission.deleteMany({ where: { sellerId: seller.id } });
    await db.returnRequest.deleteMany({ where: { sellerId: seller.id } });
    await db.shipment.deleteMany({ where: { sellerId: seller.id } });
    await db.order.deleteMany({ where: { userId: owner.id } });
    await db.inventoryStock.deleteMany({ where: { locationId: location.id } });
    await db.inventoryLocation.delete({ where: { id: location.id } });
    await db.warehouse.delete({ where: { id: warehouse.id } });
    await db.product.deleteMany({ where: { sellerId: seller.id } });
    await db.category.delete({ where: { id: category.id } });
    await db.sellerProfile.delete({ where: { id: seller.id } });
    await db.user.delete({ where: { id: owner.id } });
  };
  return { seller, owner, product, order, payout, cleanup };
}
