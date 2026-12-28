import { afterAll, beforeAll, expect, it } from "vitest";
import { db, exportUserData } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { customerBoundaryFixture } from "./helpers/customer-boundary-fixture";

const run = integrationSuite();
run("personal export observes current company membership", () => {
  let f: Awaited<ReturnType<typeof customerBoundaryFixture>>;
  let personalId: string, currentId: string;
  beforeAll(async () => {
    f = await customerBoundaryFixture();
    personalId = (await f.order()).id;
    currentId = (await f.order({ companyId: f.companies[0]!.id })).id;
    await f.order({ companyId: f.companies[1]!.id });
    await f.order({ userId: f.colleague.id, companyId: f.companies[0]!.id });
    await f.order({ userId: f.colleague.id });
  });
  afterAll(async () => { await f?.cleanup(); });

  it("exports own personal and current-company orders with scope, excluding other companies and members' PII", async () => {
    const exported = await exportUserData(f.buyer.id, f.buyer.id);
    expect(exported.orders).toHaveLength(2);
    expect(exported.orders).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: personalId, scope: "personal" }),
      expect.objectContaining({ id: currentId, scope: "company" }),
    ]));
    expect(JSON.stringify(exported)).not.toContain(f.colleague.email);
    expect(JSON.stringify(exported)).not.toContain(f.colleague.id);
  });

  it("exports personal orders only immediately after membership deactivation", async () => {
    await db.companyMember.update({ where: { userId: f.buyer.id }, data: { isActive: false } });
    const exported = await exportUserData(f.buyer.id, f.buyer.id);
    expect(exported.orders).toEqual([expect.objectContaining({ id: personalId, scope: "personal" })]);
  });

  it("exports personal orders only after the membership row is removed", async () => {
    await db.companyMember.delete({ where: { userId: f.buyer.id } });
    const exported = await exportUserData(f.buyer.id, f.buyer.id);
    expect(exported.orders).toEqual([expect.objectContaining({ id: personalId, scope: "personal" })]);
    expect(JSON.stringify(exported)).not.toContain(f.colleague.email);
  });
});
