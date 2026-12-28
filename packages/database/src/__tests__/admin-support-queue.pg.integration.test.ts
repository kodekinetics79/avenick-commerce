import { afterAll, expect, it } from "vitest";
import { db } from "../index";
import { getAdminSupportQueue } from "../services/support";
import { integrationSuite } from "../testing/integration-db";
const run = integrationSuite();
let userId = "";
run("admin support queue reachability", () => {
  afterAll(async () => {
    if (!userId) return;
    await db.supportTicket.deleteMany({ where: { userId } });
    await db.user.delete({ where: { id: userId } });
  });
  it("does not bury an open request behind the 100 newest closed tickets", async () => {
    const stamp = `queue-${Date.now()}`;
    userId = (await db.user.create({ data: { email: `${stamp}@example.test`, firstName: "Queue", lastName: "Buyer", role: "CONSUMER" } })).id;
    const data = { userId, subject: stamp, description: "Test request", category: "OTHER", priority: "NORMAL" as const };
    const live = await db.supportTicket.create({ data: { ...data, ticketNumber: `${stamp}-open`, status: "OPEN", createdAt: new Date(Date.now() - 3600000) } });
    await db.supportTicket.createMany({ data: Array.from({ length: 101 }, (_, i) => ({ ...data, ticketNumber: `${stamp}-${i}`, status: "CLOSED" })) });
    // Walk all live pages: other suites may have open tickets in this disposable DB.
    const first = await getAdminSupportQueue();
    const count = first.counts.filter(c => ["OPEN", "IN_PROGRESS"].includes(c.status)).reduce((n, c) => n + c._count._all, 0);
    const ids = [...first.live.map(t => t.id)];
    for (let p = 2; p <= Math.ceil(count / first.limit); p++) ids.push(...(await getAdminSupportQueue(p)).live.map(t => t.id));
    expect(ids).toContain(live.id);
    expect(new Set(ids).size).toBe(count);
    expect(first.settled).toHaveLength(25);
  });
});
