import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";

const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: async () => null }));
import { GET as returns, POST as createReturn } from "../returns/route";
import { GET as exportData } from "./data-export/route";
import { GET as orders } from "../orders/route";
import { GET as support } from "../support/route";
import { GET as workspace } from "./workspace/route";

const run = integrationSuite();
let userId = "";
const cutoff = new Date("2026-12-28T10:00:00Z");
const at = cutoff.getTime() / 1000;

run("customer HTTP session revocation parity against PostgreSQL", () => {
  beforeAll(async () => {
    const user = await db.user.create({ data: {
      email: `customer-session-${Date.now()}@example.test`, firstName: "Session", lastName: "Audit",
      role: "CONSUMER", status: "ACTIVE", sessionsValidAfter: cutoff,
    } });
    userId = user.id;
  });
  beforeEach(() => { mocks.auth.mockResolvedValue({ user: { id: userId }, authAt: at - 1 }); });
  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { actorId: userId } });
    await db.user.delete({ where: { id: userId } });
  });

  const endpoints = [
    ["returns", () => returns(new NextRequest("http://localhost/api/returns"))],
    ["return create", () => createReturn(new NextRequest("http://localhost/api/returns", {
      method: "POST", body: JSON.stringify({ orderId: "absent", reason: "Damaged", items: [{ orderItemId: "absent", quantity: 1 }] }),
    }))],
    ["data export", () => exportData()],
    ["orders", () => orders(new NextRequest("http://localhost/api/orders"))],
    ["support", () => support()],
    ["workspace", () => workspace()],
  ] as const;
  it.each(endpoints)("%s denies a revoked session", async (_, request) => {
    expect((await request()).status).toBe(401);
  });
  it.each(endpoints)("%s denies an undated session after revocation", async (_, request) => {
    mocks.auth.mockResolvedValue({ user: { id: userId } });
    expect((await request()).status).toBe(401);
  });
  it.each(endpoints.filter(([name]) => name !== "return create"))("%s still allows a fresh session", async (_, request) => {
    mocks.auth.mockResolvedValue({ user: { id: userId }, authAt: at + 1 });
    expect((await request()).status).toBe(200);
  });
});
