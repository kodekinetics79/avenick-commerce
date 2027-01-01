import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import {
  DEPLOYED_INTEGRATION_INBOX_HANDLERS,
  getIntegrationRuntimeReadiness,
  processIntegrationInboxMessage,
  runIntegrationInboxWorkerOnce,
} from "../services/integration-worker";
import {
  claimIntegrationInbox,
  finalizeOrderIntegrationOutbox,
  markIntegrationInboxProcessed,
  recordIntegrationInbound,
  redriveIntegrationInbox,
  StaleIntegrationLeaseError,
} from "../services/integrations";
import { createSellerShipment } from "../services/seller-shipments";
import { advanceSellerOrderItems } from "../services/seller-fulfillment";
import { adminAdvanceOrder } from "../services/admin-operations";
import { finalizeInternalOrderPayment } from "../services/payments";

const run = integrationSuite("parallel");
const marker = `inbound-worker-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
let actorId = "";
let orderId = "";

run("deployed inbound integration worker", () => {
  beforeAll(async () => {
    const actor = await db.user.create({ data: {
      email: `${marker}@example.test`, firstName: "Inbound", lastName: "Worker", role: "ADMIN", status: "ACTIVE",
    } });
    actorId = actor.id;
    const order = await db.order.create({ data: {
      orderNumber: marker, userId: actor.id, type: "B2B", currency: "AED",
      subtotal: 100, vatAmount: 5, total: 105, shippingAddress: { city: "Dubai" },
    } });
    orderId = order.id;
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { OR: [{ actorId }, { entityId: { startsWith: marker } }] } });
    await db.integrationInbox.deleteMany({ where: { source: { startsWith: marker } } });
    await db.orderIntegrationState.deleteMany({ where: { orderId } });
    await db.order.deleteMany({ where: { id: orderId } });
    await db.integrationWorkerHealth.deleteMany({ where: { workerId: { startsWith: marker } } });
    await db.user.deleteMany({ where: { id: actorId } });
  });

  it("dispatches an ERP status through claim, handler and fenced acknowledgement", async () => {
    const source = `${marker}-erp`;
    const received = await recordIntegrationInbound({
      tenantKey: marker,
      source,
      externalEventId: `${marker}-accepted`,
      eventType: "ORDER_STATUS_CHANGED",
      payload: { orderId, status: "ACCEPTED", externalOrderId: "ERP-100", correlationId: "corr-100" },
    });
    const result = await runIntegrationInboxWorkerOnce({
      workerId: `${marker}-dispatch`, handlers: DEPLOYED_INTEGRATION_INBOX_HANDLERS, source, limit: 1,
    });
    expect(result).toMatchObject({ claimed: 1, results: [{ status: "PROCESSED" }] });
    await expect(db.integrationInbox.findUniqueOrThrow({ where: { id: received.row.id } }))
      .resolves.toMatchObject({ status: "PROCESSED", leaseOwner: null, lastError: null });
    await expect(db.orderIntegrationState.findUniqueOrThrow({
      where: { tenantKey_orderId_system: { tenantKey: marker, orderId, system: source } },
    })).resolves.toMatchObject({ state: "ACCEPTED", externalOrderId: "ERP-100", correlationId: "corr-100" });
  });

  it("allows only one terminal winner for two claimed opposing ERP statuses", async () => {
    const source = `${marker}-opposing`;
    await Promise.all([
      recordIntegrationInbound({
        tenantKey: marker, source, externalEventId: `${marker}-opposing-accepted`, eventType: "ORDER_STATUS_CHANGED",
        payload: { orderId, status: "ACCEPTED", externalOrderId: "ERP-WINNER" },
      }),
      recordIntegrationInbound({
        tenantKey: marker, source, externalEventId: `${marker}-opposing-rejected`, eventType: "ORDER_STATUS_CHANGED",
        payload: { orderId, status: "REJECTED", reason: "ERP_REJECTED" },
      }),
    ]);
    const [first] = await claimIntegrationInbox({ workerId: `${marker}-opposing-a`, source, limit: 1 });
    const [second] = await claimIntegrationInbox({ workerId: `${marker}-opposing-b`, source, limit: 1 });
    expect(first?.id).not.toBe(second?.id);

    let release!: () => void;
    let locked!: () => void;
    const releaseSignal = new Promise<void>((resolve) => { release = resolve; });
    const lockedSignal = new Promise<void>((resolve) => { locked = resolve; });
    const blocker = db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp-state:${marker}:${orderId}:${source}`}))`;
      locked();
      await releaseSignal;
    });
    await lockedSignal;
    const processes = [first!, second!].map((lease) => processIntegrationInboxMessage(
      lease,
      DEPLOYED_INTEGRATION_INBOX_HANDLERS["*:ORDER_STATUS_CHANGED"]!,
    ));
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    await blocker;
    const results = await Promise.all(processes);

    expect(results.map((result) => result.status).sort()).toEqual(["PROCESSED", "RETRY"]);
    const state = await db.orderIntegrationState.findUniqueOrThrow({
      where: { tenantKey_orderId_system: { tenantKey: marker, orderId, system: source } },
    });
    expect(["ACCEPTED", "REJECTED"]).toContain(state.state);
    const inbox = await db.integrationInbox.findMany({ where: { source }, select: { status: true } });
    expect(inbox.map((row) => row.status).sort()).toEqual(["PROCESSED", "RETRY"]);
  });

  it("records an ERP rejection on the order and refuses to ship it", async () => {
    const owner = await db.user.create({ data: {
      email: `${marker}-seller@example.test`, firstName: "Seller", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE",
    } });
    const seller = await db.sellerProfile.create({ data: {
      userId: owner.id, businessNameEn: marker, crNumber: marker, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE",
    } });
    const category = await db.category.create({ data: { nameEn: marker, nameAr: marker, slug: marker } });
    const product = await db.product.create({ data: {
      sellerId: seller.id, categoryId: category.id, sku: marker, slug: marker, nameEn: marker, nameAr: marker, status: "ACTIVE",
    } });
    const makeOrder = (suffix: string) => db.order.create({ data: {
      orderNumber: `${marker}-${suffix}`, userId: actorId, type: "B2B", status: "CONFIRMED", currency: "AED",
      subtotal: 100, vatAmount: 5, total: 105, shippingAddress: {}, paymentMethod: "MOCK",
      items: { create: {
        productId: product.id, sellerId: seller.id, sku: product.sku, nameEn: product.nameEn, nameAr: product.nameAr,
        quantity: 1, unitPrice: 100, vatAmount: 5, total: 105, status: "CONFIRMED",
      } },
    } });
    const inbound = await makeOrder("inbound");
    const outbound = await makeOrder("outbound");
    const source = `${marker}-reject`;
    try {
      for (const event of ["first", "again"]) {
        await recordIntegrationInbound({
          tenantKey: marker, source, externalEventId: `${marker}-reject-${event}`, eventType: "ORDER_STATUS_CHANGED",
          payload: { orderId: inbound.id, status: "REJECTED", reason: "CREDIT_HOLD_INTERNAL" },
        });
      }
      await runIntegrationInboxWorkerOnce({
        workerId: `${marker}-reject`, handlers: DEPLOYED_INTEGRATION_INBOX_HANDLERS, source, limit: 2,
      });

      const lease = await db.integrationOutbox.create({ data: {
        tenantKey: marker, aggregateType: "Order", aggregateId: outbound.id, eventType: "ORDER_CREATED", destination: source,
        payload: {}, idempotencyKey: `${marker}-outbound`, status: "PROCESSING", leaseOwner: marker,
        leaseExpiresAt: new Date(Date.now() + 60_000),
      } });
      await finalizeOrderIntegrationOutbox(lease, {
        disposition: "REJECTED", system: source, orderId: outbound.id, reason: "CREDIT_HOLD_INTERNAL", correlationId: "corr-r",
      });

      for (const order of [inbound, outbound]) {
        const history = await db.orderStatusHistory.findMany({ where: { orderId: order.id } });
        expect(history).toHaveLength(1);
        expect(history[0]).toMatchObject({ status: "CONFIRMED", message: "Order rejected by the ERP system" });
        await expect(createSellerShipment({ orderId: order.id, sellerId: seller.id, actorId: owner.id }))
          .rejects.toThrow(/not eligible.*ERP/i);
        await expect(advanceSellerOrderItems({
          orderId: order.id, sellerId: seller.id, actorId: owner.id, status: "PROCESSING",
        })).rejects.toThrow(/ERP system rejected/i);
        await expect(adminAdvanceOrder({
          orderId: order.id, actorId, to: "PROCESSING",
        })).rejects.toThrow(/ERP system rejected/i);
        await expect(finalizeInternalOrderPayment({
          orderId: order.id, method: "MOCK", pilotMockAllowed: true, actorId,
        })).rejects.toThrow(/ERP system rejected/i);
      }
      expect(await db.shipment.count({ where: { sellerId: seller.id } })).toBe(0);
      expect(await db.orderItem.count({
        where: { orderId: { in: [inbound.id, outbound.id] }, status: { not: "CONFIRMED" } },
      })).toBe(0);
    } finally {
      await db.integrationOutbox.deleteMany({ where: { tenantKey: marker } });
      await db.auditLog.deleteMany({ where: { actorId: owner.id } });
      await db.shipment.deleteMany({ where: { sellerId: seller.id } });
      await db.orderIntegrationState.deleteMany({ where: { orderId: { in: [inbound.id, outbound.id] } } });
      await db.order.deleteMany({ where: { id: { in: [inbound.id, outbound.id] } } });
      await db.product.delete({ where: { id: product.id } });
      await db.category.delete({ where: { id: category.id } });
      await db.sellerProfile.delete({ where: { id: seller.id } });
      await db.user.delete({ where: { id: owner.id } });
    }
  });

  it("does not release a paid ERP-routed order for fulfillment before acceptance", async () => {
    const owner = await db.user.create({ data: {
      email: `${marker}-pending-seller@example.test`, firstName: "Seller", lastName: "Pending", role: "SELLER_OWNER", status: "ACTIVE",
    } });
    const seller = await db.sellerProfile.create({ data: {
      userId: owner.id, businessNameEn: `${marker}-pending`, crNumber: `${marker}-pending`,
      type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE",
    } });
    const category = await db.category.create({ data: { nameEn: `${marker}-pending`, nameAr: `${marker}-pending`, slug: `${marker}-pending` } });
    const product = await db.product.create({ data: {
      sellerId: seller.id, categoryId: category.id, sku: `${marker}-pending`, slug: `${marker}-pending`,
      nameEn: `${marker}-pending`, nameAr: `${marker}-pending`, status: "ACTIVE",
    } });
    const order = await db.order.create({ data: {
      orderNumber: `${marker}-pending`, userId: actorId, type: "B2B", status: "CONFIRMED", paymentStatus: "PAID",
      currency: "AED", subtotal: 100, vatAmount: 5, total: 105, shippingAddress: {},
      items: { create: {
        productId: product.id, sellerId: seller.id, sku: product.sku, nameEn: product.nameEn, nameAr: product.nameAr,
        quantity: 1, unitPrice: 100, vatAmount: 5, total: 105, status: "CONFIRMED",
      } },
    } });
    await db.orderIntegrationState.create({ data: {
      tenantKey: marker, orderId: order.id, system: "ERP", state: "PENDING_VALIDATION",
    } });
    try {
      await expect(advanceSellerOrderItems({
        orderId: order.id, sellerId: seller.id, actorId: owner.id, status: "PROCESSING",
      })).rejects.toThrow(/has not accepted/i);
      await expect(createSellerShipment({ orderId: order.id, sellerId: seller.id, actorId: owner.id }))
        .rejects.toThrow(/has not accepted/i);
      await expect(adminAdvanceOrder({ orderId: order.id, actorId, to: "PROCESSING" }))
        .rejects.toThrow(/has not accepted/i);
      await expect(db.orderItem.findFirstOrThrow({ where: { orderId: order.id } }))
        .resolves.toMatchObject({ status: "CONFIRMED" });
    } finally {
      await db.orderIntegrationState.deleteMany({ where: { orderId: order.id } });
      await db.order.deleteMany({ where: { id: order.id } });
      await db.product.deleteMany({ where: { id: product.id } });
      await db.category.deleteMany({ where: { id: category.id } });
      await db.sellerProfile.deleteMany({ where: { id: seller.id } });
      await db.user.deleteMany({ where: { id: owner.id } });
    }
  });

  it("retries, dead-letters, redrives and commits handler writes with acknowledgement", async () => {
    const source = `${marker}-retry`;
    const received = await recordIntegrationInbound({
      tenantKey: marker, source, externalEventId: `${marker}-retry-event`, eventType: "TEST", payload: { ok: true },
    });
    const [lease] = await claimIntegrationInbox({ workerId: `${marker}-failure`, source, limit: 1 });
    const failed = await processIntegrationInboxMessage(lease!, async () => { throw new Error("handler unavailable"); }, 1);
    expect(failed.status).toBe("DEAD");
    await expect(db.integrationInbox.findUniqueOrThrow({ where: { id: received.row.id } }))
      .resolves.toMatchObject({ status: "DEAD", attempts: 1, lastError: "handler unavailable" });

    await redriveIntegrationInbox(received.row.id, actorId);
    await expect(db.auditLog.findFirst({
      where: { actorId, entityType: "IntegrationInbox", entityId: received.row.id },
      orderBy: { createdAt: "desc" },
    })).resolves.toMatchObject({ action: "STATUS_CHANGE", after: { action: "MANUAL_REDRIVE", source } });
    const completed = await runIntegrationInboxWorkerOnce({
      workerId: `${marker}-redrive`, source, limit: 1,
      handlers: {
        [`${source}:TEST`]: async ({ message, tx, idempotencyKey }) => {
          await tx.auditLog.create({ data: {
            actorId, entityType: "InboundHandler", entityId: message.externalEventId, action: "CREATE",
            after: { idempotencyKey },
          } });
        },
      },
    });
    expect(completed).toMatchObject({ claimed: 1, results: [{ status: "PROCESSED" }] });
    expect(await db.auditLog.count({ where: { entityType: "InboundHandler", entityId: received.row.externalEventId } })).toBe(1);
  });

  it("reclaims an expired lease and fences the stale inbound worker", async () => {
    const source = `${marker}-fence`;
    const received = await recordIntegrationInbound({
      tenantKey: marker, source, externalEventId: `${marker}-fence-event`, eventType: "TEST", payload: {},
    });
    const [stale] = await claimIntegrationInbox({ workerId: `${marker}-stale`, source, limit: 1 });
    await db.integrationInbox.update({ where: { id: received.row.id }, data: { leaseExpiresAt: new Date(0) } });
    const [owner] = await claimIntegrationInbox({ workerId: `${marker}-owner`, source, limit: 1 });
    expect(owner).toMatchObject({ id: received.row.id, fencingToken: stale!.fencingToken + 1 });
    await expect(markIntegrationInboxProcessed(stale!)).rejects.toBeInstanceOf(StaleIntegrationLeaseError);
    await expect(markIntegrationInboxProcessed(owner!)).resolves.toBeUndefined();
  });

  it("reports inbound backlog, age, dead letters and expired leases in readiness", async () => {
    const source = `${marker}-readiness`;
    await db.integrationInbox.createMany({ data: [
      { tenantKey: marker, source, externalEventId: `${marker}-ready-pending`, eventType: "TEST", payload: {}, status: "RECEIVED", receivedAt: new Date(Date.now() - 10_000) },
      { tenantKey: marker, source, externalEventId: `${marker}-ready-dead`, eventType: "TEST", payload: {}, status: "DEAD" },
      { tenantKey: marker, source, externalEventId: `${marker}-ready-expired`, eventType: "TEST", payload: {}, status: "PROCESSING", leaseOwner: "gone", leaseExpiresAt: new Date(0) },
    ] });
    const readiness = await getIntegrationRuntimeReadiness();
    expect(readiness.inboxBacklog).toBeGreaterThanOrEqual(1);
    expect(readiness.inboxDead).toBeGreaterThanOrEqual(1);
    expect(readiness.inboxOverdue).toBeGreaterThanOrEqual(1);
    expect(readiness.inboundAgeMs).toBeGreaterThanOrEqual(9_000);
    expect(readiness.ok).toBe(true);
    expect(readiness.degraded).toBe(true);
  });
});
