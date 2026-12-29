/** Sellers see who bought, never how to reach their account: no buyer email or account phone. */
import { expect, it } from "vitest";
import { db } from "../index";
import { getSellerOrderProjections } from "../services/seller-order-projections";
import { listSellerSupportTickets } from "../services/support";
import { integrationSuite } from "../testing/integration-db";
import { customerBoundaryFixture } from "./helpers/customer-boundary-fixture";

const run = integrationSuite();

run("buyer contact details in seller reads", () => {
  it("leaves the buyer's email and account phone out of seller order and support reads", async () => {
    const fixture = await customerBoundaryFixture();
    const sellerId = fixture.sellers[0]!.id;
    const phone = `+9715${Date.now().toString().slice(-8)}`;
    await db.user.update({ where: { id: fixture.buyer.id }, data: { phone } });
    const order = await fixture.order();
    // The buyer's order ticket is linked to the seller, as POST /api/support does.
    const ticket = await db.supportTicket.create({ data: {
      userId: fixture.buyer.id, sellerId, ticketNumber: `contact-${order.id}`, orderRef: order.orderNumber,
      subject: "Delivery question", description: "Where is it?",
    } });
    try {
      const orders = await getSellerOrderProjections(sellerId, {});
      const tickets = await listSellerSupportTickets(sellerId);
      expect(orders.orders[0]!.user).toEqual({ firstName: "buyer", lastName: fixture.buyer.lastName });
      // Ticket reads join no user record at all (finding 17).
      expect(tickets.tickets[0]).not.toHaveProperty("user");
      for (const read of [orders, tickets]) {
        expect(JSON.stringify(read)).not.toContain(fixture.buyer.email);
        expect(JSON.stringify(read)).not.toContain(phone);
      }
    } finally {
      await db.supportTicket.delete({ where: { id: ticket.id } });
      await fixture.cleanup();
    }
  });
});
