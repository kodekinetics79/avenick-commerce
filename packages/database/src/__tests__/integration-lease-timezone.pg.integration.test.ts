import { afterAll, beforeAll, expect, it } from "vitest";
import { integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const marker = `lease-tz-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
let database: typeof import("../index")["db"];
let integration: typeof import("../services/integrations");
let priorUrl: string | undefined;

run("integration leases under a non-UTC database session", () => {
  beforeAll(async () => {
    priorUrl = process.env.DATABASE_URL;
    const connection = new URL(priorUrl!);
    connection.searchParams.set("connection_limit", "1");
    process.env.DATABASE_URL = connection.toString();
    database = (await import("../index")).db;
    integration = await import("../services/integrations");
  });

  afterAll(async () => {
    if (database) {
      await database.integrationInbox.deleteMany({ where: { source: { startsWith: marker } } });
      await database.integrationOutbox.deleteMany({ where: { destination: { startsWith: marker } } });
      await database.$disconnect();
    }
    if (priorUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = priorUrl;
  });

  it.each(["America/New_York", "Asia/Riyadh"])("maintains lease ownership and fencing in %s", async (zone) => {
    await database.$executeRawUnsafe(zone === "Asia/Riyadh" ? "SET TIME ZONE 'Asia/Riyadh'" : "SET TIME ZONE 'America/New_York'");
    const actual = await database.$queryRawUnsafe<Array<{ TimeZone: string }>>("SHOW TIME ZONE");
    expect(actual[0]?.TimeZone).toBe(zone);
    const source = `${marker}-${zone.replace("/", "-")}-fence`;
    const inbox = await database.integrationInbox.create({ data: { source, externalEventId: source, eventType: "TEST", payload: {} } });
    const outbox = await database.integrationOutbox.create({ data: { destination: source, aggregateType: "TEST", aggregateId: marker, eventType: "TEST", idempotencyKey: source, payload: {} } });
    const [inboxLease] = await integration.claimIntegrationInbox({ workerId: `${marker}-i`, source, limit: 1 });
    const [outboxLease] = await integration.claimIntegrationOutbox({ workerId: `${marker}-o`, destination: source, limit: 1 });
    expect(inboxLease?.id).toBe(inbox.id);
    expect(outboxLease?.id).toBe(outbox.id);
    expect(inboxLease!.leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(outboxLease!.leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(await integration.claimIntegrationInbox({ workerId: `${marker}-i2`, source, limit: 1 })).toHaveLength(0);
    expect(await integration.claimIntegrationOutbox({ workerId: `${marker}-o2`, destination: source, limit: 1 })).toHaveLength(0);
    await database.integrationInbox.update({ where: { id: inbox.id }, data: { leaseExpiresAt: new Date(0) } });
    await database.integrationOutbox.update({ where: { id: outbox.id }, data: { leaseExpiresAt: new Date(0) } });
    const [newInboxLease] = await integration.claimIntegrationInbox({ workerId: `${marker}-new-i`, source, limit: 1 });
    const [newOutboxLease] = await integration.claimIntegrationOutbox({ workerId: `${marker}-new-o`, destination: source, limit: 1 });
    expect(newInboxLease!.fencingToken).toBe(inboxLease!.fencingToken + 1);
    expect(newOutboxLease!.fencingToken).toBe(outboxLease!.fencingToken + 1);
    await expect(integration.markIntegrationInboxProcessed(inboxLease!)).rejects.toBeInstanceOf(integration.StaleIntegrationLeaseError);
    await expect(integration.completeIntegrationOutbox(outboxLease!)).rejects.toBeInstanceOf(integration.StaleIntegrationLeaseError);
    await expect(integration.markIntegrationInboxProcessed(newInboxLease!)).resolves.toBeUndefined();
    await expect(integration.completeIntegrationOutbox(newOutboxLease!)).resolves.toBeUndefined();
  });

  it.each(["America/New_York", "Asia/Riyadh"])("honors retry and expiration instants in %s", async (zone) => {
    await database.$executeRawUnsafe(zone === "Asia/Riyadh" ? "SET TIME ZONE 'Asia/Riyadh'" : "SET TIME ZONE 'America/New_York'");
    const source = `${marker}-${zone.replace("/", "-")}-due`;
    const future = new Date(Date.now() + 60 * 60_000);
    const past = new Date(Date.now() - 60_000);
    await database.integrationInbox.createMany({ data: [
      { source, externalEventId: `${source}-future`, eventType: "TEST", payload: {}, status: "RETRY", nextAttemptAt: future },
      { source, externalEventId: `${source}-expired`, eventType: "TEST", payload: {}, status: "PROCESSING", leaseOwner: "old", leaseExpiresAt: past },
    ] });
    await database.integrationOutbox.createMany({ data: [
      { destination: source, aggregateType: "TEST", aggregateId: marker, eventType: "TEST", idempotencyKey: `${source}-future`, payload: {}, status: "RETRY", nextAttemptAt: future },
      { destination: source, aggregateType: "TEST", aggregateId: marker, eventType: "TEST", idempotencyKey: `${source}-expired`, payload: {}, status: "PROCESSING", leaseOwner: "old", leaseExpiresAt: past },
    ] });
    const inbox = await integration.claimIntegrationInbox({ workerId: `${marker}-i`, source });
    const outbox = await integration.claimIntegrationOutbox({ workerId: `${marker}-o`, destination: source });
    expect(inbox.map((item) => item.externalEventId)).toEqual([`${source}-expired`]);
    expect(outbox.map((item) => item.idempotencyKey)).toEqual([`${source}-expired`]);
  });
});
