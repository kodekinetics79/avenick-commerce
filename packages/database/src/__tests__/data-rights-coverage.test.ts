import { Prisma as ClientPrisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { client: "db" | "tx"; model: string; method: string; args: any };

const h = vi.hoisted(() => {
  const calls: Array<{ client: "db" | "tx"; model: string; method: string; args: any }> = [];
  const results: Record<string, unknown> = {};
  function fake(name: "db" | "tx", tx?: unknown): any {
    return new Proxy({}, {
      get: (_target, model: string) => {
        if (model === "then") return undefined;
        if (model === "$executeRaw") return async () => 1;
        if (model === "$transaction") return async (run: (client: unknown) => unknown) => run(tx);
        return new Proxy({}, {
          get: (_m, method: string) => async (args: any) => {
            calls.push({ client: name, model, method, args });
            const key = `${model}.${method}`;
            if (key in results) {
              const result = results[key];
              return typeof result === "function" ? result(args) : result;
            }
            if (method === "findMany") return [];
            if (method === "findUnique" || method === "findFirst") return null;
            if (method === "count") return 0;
            return { count: 0 };
          },
        });
      },
    });
  }
  return { calls, results, db: fake("db", fake("tx")) };
});

// Only the database boundary is substituted.
vi.mock("../index", async () => {
  const client = await vi.importActual<typeof import("@prisma/client")>("@prisma/client");
  return { db: h.db, Prisma: client.Prisma, AuditAction: client.AuditAction };
});

import { eraseUserData, exportUserData, USER_RELATION_POLICY } from "../services/data-rights";
import { NON_DEMO_REVIEW_WHERE } from "../services/products";

const SUBJECT = "user-subject";
const COLLEAGUE = "user-colleague";
const WRITES = ["delete", "deleteMany", "update", "updateMany"];

const userRelations = ClientPrisma.dmmf.datamodel.models
  .find((model) => model.name === "User")!
  .fields.filter((field) => field.kind === "object")
  .map((field) => field.name);

const find = (model: string, method: string): Call | undefined =>
  h.calls.find((call) => call.model === model && call.method === method);

beforeEach(() => {
  h.calls.length = 0;
  for (const key of Object.keys(h.results)) delete h.results[key];
  h.results["user.findUnique"] = (args: any) =>
    args.where.id === SUBJECT
      ? { id: SUBJECT, email: "Subject@example.test", phone: "+971500000001", status: "ACTIVE", deletedAt: null, companyMember: { companyId: "company-1" } }
      : { role: "SUPER_ADMIN", status: "ACTIVE", deletedAt: null };
});

describe("every User relation is classified for data rights", () => {
  it("fails when a relation is added to User without an export and erasure decision", () => {
    expect(Object.keys(USER_RELATION_POLICY).sort()).toEqual([...userRelations].sort());
  });

  it("writes, inside the erasure transaction, to every relation it says it deletes or anonymises", async () => {
    await eraseUserData(SUBJECT, "admin");
    for (const [relation, policy] of Object.entries(USER_RELATION_POLICY)) {
      if (policy.erasure === "retain") continue;
      const written = h.calls.some(
        (call) => call.client === "tx" && call.model === policy.model && WRITES.includes(call.method),
      );
      expect(written, relation).toBe(true);
    }
  });

  it("reads every relation it says it exports", async () => {
    await exportUserData(SUBJECT, SUBJECT);
    for (const [relation, policy] of Object.entries(USER_RELATION_POLICY)) {
      if (!policy.exported) continue;
      expect(h.calls.some((call) => call.model === policy.model && call.method.startsWith("find")), relation).toBe(true);
    }
  });
});

describe("erasure", () => {
  it("removes the personal-only rows and revokes every session", async () => {
    await eraseUserData(SUBJECT, "admin");
    for (const model of ["cart", "refreshToken", "deviceToken", "companyMember", "companyJoinRequest", "sellerMembership"]) {
      expect(find(model, "deleteMany")?.args.where, model).toEqual({ userId: SUBJECT });
    }
    expect(find("customerActivity", "deleteMany")?.args.where).toEqual({ buyerId: SUBJECT });
    expect(find("otpChallenge", "deleteMany")?.args.where).toEqual({ phone: "+971500000001" });
    expect(find("sellerInvitation", "deleteMany")?.args.where).toEqual({ email: "subject@example.test" });
    expect(find("user", "update")?.args.data.sessionsValidAfter).toBeInstanceOf(Date);
  });

  it("strips free text without removing the rows other records depend on", async () => {
    await eraseUserData(SUBJECT, "admin");
    expect(find("productReview", "updateMany")?.args).toEqual({
      where: { userId: SUBJECT, ...NON_DEMO_REVIEW_WHERE }, data: { title: null, body: null },
    });
    expect(find("sellerCustomer", "updateMany")?.args).toEqual({ where: { buyerId: SUBJECT }, data: { notes: null, tags: [] } });
  });

  it("keeps a company's address and only detaches the person from it", async () => {
    await eraseUserData(SUBJECT, "admin");
    expect(find("address", "deleteMany")?.args.where).toEqual({ userId: SUBJECT, companyId: null });
    expect(find("address", "updateMany")?.args).toEqual({
      where: { userId: SUBJECT, companyId: { not: null } }, data: { userId: null },
    });
  });

  it("changes nothing that belongs to a seller organisation", async () => {
    await eraseUserData(SUBJECT, "admin");
    const orgModels = ["sellerProfile", "sellerPayout", "sellerDocument", "product"];
    expect(h.calls.filter((call) => WRITES.includes(call.method) && orgModels.includes(call.model))).toEqual([]);
    expect(USER_RELATION_POLICY.sellerProfile?.erasure).toBe("retain");
  });

  it("blanks the person's own tickets but not the ones they opened for a seller organisation", async () => {
    await eraseUserData(SUBJECT, "admin");
    // A buyer's order ticket also carries a sellerId; a seller organisation
    // ticket is the one the requester opened with a SELLER reply.
    expect(find("supportTicket", "updateMany")?.args).toEqual({
      where: {
        userId: SUBJECT,
        OR: [{ sellerId: null }, { replies: { none: { authorId: SUBJECT, authorRole: "SELLER" } } }],
      },
      data: { subject: "[erased]", description: "[erased]" },
    });
  });

  it("never deletes commercial or accounting records", async () => {
    await eraseUserData(SUBJECT, "admin");
    const protectedModels = [
      "order", "orderItem", "payment", "refund", "taxInvoice", "returnRequest", "rFQRequest", "rFQQuote",
      "purchaseOrder", "message", "company", "sellerProfile", "supportTicket", "productReview", "auditLog", "user",
    ];
    expect(h.calls.filter((call) => call.method.startsWith("delete") && protectedModels.includes(call.model))).toEqual([]);
  });
});

describe("export", () => {
  it("includes the terms consent record", async () => {
    await exportUserData(SUBJECT, SUBJECT);
    expect(find("user", "findUnique")?.args.select).toMatchObject({ termsVersion: true, termsAcceptedAt: true });
  });

  it("returns the person's membership, RFQs, returns, messages and devices", async () => {
    const exported = await exportUserData(SUBJECT, SUBJECT);
    for (const key of [
      "companyMembership", "companyJoinRequest", "sellerProfile", "sellerMemberships", "adminProfile", "cart",
      "signInDevices", "pushDevices", "rfqs", "purchaseOrders", "returns", "messages", "supportReplies",
      "customerActivity",
    ]) expect(exported, key).toHaveProperty(key);
  });

  it("never selects a password hash, a token or an audit payload", async () => {
    await exportUserData(SUBJECT, SUBJECT);
    for (const model of ["user", "refreshToken", "deviceToken", "auditLog", "sellerProfile"]) {
      const call = h.calls.find((row) => row.model === model && row.method.startsWith("find"));
      expect(call?.args.select, `${model} must be an explicit select`).toBeDefined();
      for (const secret of ["passwordHash", "token", "tokenHash", "before", "after", "bankDetails"]) {
        expect(call!.args.select, `${model}.${secret}`).not.toHaveProperty(secret);
      }
    }
  });

  it("limits company records to a current active membership", async () => {
    await exportUserData(SUBJECT, SUBJECT);
    const current = expect.objectContaining({
      status: "ACTIVE",
      deletedAt: null,
      members: { some: expect.objectContaining({ userId: SUBJECT, isActive: true }) },
    });
    expect(find("rFQRequest", "findMany")?.args.where).toEqual({
      buyerId: SUBJECT, OR: [{ companyId: null }, { company: current }],
    });
    expect(find("purchaseOrder", "findMany")?.args.where).toEqual({
      company: current, OR: [{ requesterId: SUBJECT }, { approverId: SUBJECT }],
    });
    expect(find("message", "findMany")?.args.where.senderId).toBe(SUBJECT);
  });

  it("takes returns only from orders the person may already see", async () => {
    h.results["order.findMany"] = [{ id: "order-1", companyId: null, items: [] }];
    await exportUserData(SUBJECT, SUBJECT);
    expect(find("returnRequest", "findMany")?.args.where).toEqual({ orderId: { in: ["order-1"] } });
  });

  it("does not leak the colleague who requested or approved a purchase order", async () => {
    h.results["purchaseOrder.findMany"] = [{ id: "po-1", requesterId: COLLEAGUE, approverId: SUBJECT }];
    const exported = await exportUserData(SUBJECT, SUBJECT);
    expect(exported.purchaseOrders).toEqual([{ id: "po-1", requestedByYou: false, approvedByYou: true }]);
    expect(JSON.stringify(exported)).not.toContain(COLLEAGUE);
  });
});
