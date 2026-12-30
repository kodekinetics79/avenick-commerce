import type { OrderStatus } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { db } from "../index";
import { getSellerDashboard } from "../services/products";
import { getSellerOrderProjections } from "../services/seller-order-projections";
import { integrationSuite } from "../testing/integration-db";
import { customerBoundaryFixture } from "./helpers/customer-boundary-fixture";

const run = integrationSuite();

run("the status a seller sees is the status of their own lines", () => {
  let f: Awaited<ReturnType<typeof customerBoundaryFixture>>;
  beforeAll(async () => { f = await customerBoundaryFixture(); });
  beforeEach(async () => { await db.order.deleteMany({ where: { items: { some: { sellerId: { in: f.sellers.map((seller) => seller.id) } } } } }); });
  afterAll(async () => { await f?.cleanup(); });

  async function order(status: OrderStatus, lines: Array<{ seller?: number; status: OrderStatus }>) {
    const created = await f.order({ lines });
    await db.order.update({ where: { id: created.id }, data: { status } });
    return created.id;
  }

  /** What one seller is shown everywhere: the list, the filter tabs and the dashboard. */
  async function expectStatus(seller: number, orderId: string, expected: OrderStatus) {
    const sellerId = f.sellers[seller]!.id;
    const listed = await getSellerOrderProjections(sellerId, {});
    expect(listed.orders.find((entry) => entry.id === orderId)?.status, "list").toBe(expected);
    for (const status of ["PENDING_PAYMENT", "CONFIRMED", "PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED", "REFUNDED"] as const) {
      const filtered = await getSellerOrderProjections(sellerId, { status });
      expect(filtered.orders.map((entry) => entry.id), `filter ${status}`).toEqual(status === expected ? [orderId] : []);
      expect(filtered.total, `count ${status}`).toBe(status === expected ? 1 : 0);
    }
    const dashboard = await getSellerDashboard(sellerId);
    expect(dashboard.recentOrders.find((entry) => entry.id === orderId)?.status, "dashboard").toBe(expected);
  }

  it("shows each seller their own progress on a shared order", async () => {
    const id = await order("CONFIRMED", [{ status: "DELIVERED" }, { seller: 1, status: "CONFIRMED" }]);
    await expectStatus(0, id, "DELIVERED");
    await expectStatus(1, id, "CONFIRMED");
  });

  it("uses the least advanced of the seller's own lines", async () => {
    const id = await order("CONFIRMED", [{ status: "SHIPPED" }, { status: "PROCESSING" }, { status: "CANCELLED" }]);
    await expectStatus(0, id, "PROCESSING");
  });

  it("does not show an unpaid order as confirmed although its lines default to it", async () => {
    const id = await order("PENDING_PAYMENT", [{ status: "CONFIRMED" }]);
    await expectStatus(0, id, "PENDING_PAYMENT");
  });

  it("keeps an order-level closure that never reached the lines", async () => {
    const id = await order("REFUNDED", [{ status: "CONFIRMED" }]);
    await expectStatus(0, id, "REFUNDED");
  });

  it("shows cancelled lines as cancelled and already shipped lines as shipped on a cancelled order", async () => {
    const id = await order("CANCELLED", [{ status: "SHIPPED" }, { seller: 1, status: "CANCELLED" }]);
    await expectStatus(0, id, "SHIPPED");
    await expectStatus(1, id, "CANCELLED");
  });
});
