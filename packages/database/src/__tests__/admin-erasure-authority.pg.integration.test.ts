import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { eraseUserData } from "../services/data-rights";
import { integrationSuite } from "../testing/integration-db";
const run = integrationSuite();
const ids: string[] = [];
run("admin erasure preserves the route's SUPER_ADMIN policy under its transaction lock", () => {
  beforeAll(async () => {
    const stamp = Date.now();
    for (const role of ["ADMIN", "CONSUMER"] as const) ids.push((await db.user.create({ data: { email: `erase-role-${role}-${stamp}@example.test`, firstName: "Role", lastName: "Test", role, status: "ACTIVE" } })).id);
  });
  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { actorId: ids[0] } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  });
  it("refuses a formerly-super administrator now holding only ADMIN", async () => {
    await expect(eraseUserData(ids[1]!, ids[0]!, { requiredRole: "SUPER_ADMIN" })).rejects.toThrow(/administrator is required/);
    expect(await db.user.findUnique({ where: { id: ids[1] } })).toMatchObject({ deletedAt: null, status: "ACTIVE" });
    expect(await db.auditLog.count({ where: { actorId: ids[0] } })).toBe(0);
  });
  it("allows the same operation once the current durable role is SUPER_ADMIN", async () => {
    await db.user.update({ where: { id: ids[0] }, data: { role: "SUPER_ADMIN" } });
    await eraseUserData(ids[1]!, ids[0]!, { requiredRole: "SUPER_ADMIN" });
    expect((await db.user.findUniqueOrThrow({ where: { id: ids[1] } })).deletedAt).not.toBeNull();
    expect(await db.auditLog.count({ where: { actorId: ids[0], entityId: ids[1] } })).toBe(1);
  });
});
