import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";

/**
 * The database side of ZATCA e-invoicing: what may never change once a document
 * is signed, and which duplicates the chain may never hold.
 *
 * An issued document cannot be deleted, so committed fixtures could never be
 * cleaned up. Every case runs inside a transaction that is rolled back.
 */
const run = integrationSuite();

const RUN = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const IMMUTABLE = /zatca_document_immutable/;

type Tx = Prisma.TransactionClient;
class Rollback extends Error {}

async function inRollback(body: (tx: Tx) => Promise<void>): Promise<void> {
  await db
    .$transaction(async (tx) => {
      await body(tx);
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
}

async function fixture(tx: Tx) {
  const key = `${RUN}-${randomUUID()}`;
  const user = await tx.user.create({
    data: { email: `zatca-${key}@example.test`, firstName: "Zatca", lastName: "Fixture", role: "SELLER_OWNER" },
  });
  const seller = await tx.sellerProfile.create({
    data: {
      userId: user.id,
      businessNameEn: "Invented Seller",
      crNumber: `ZATCA-${key}`,
      type: "DISTRIBUTOR",
      country: "SA",
      city: "Riyadh",
    },
  });
  const order = await tx.order.create({
    data: {
      orderNumber: `ZATCA-${key}`,
      userId: user.id,
      type: "B2C",
      currency: "SAR",
      subtotal: 100,
      vatAmount: 15,
      total: 115,
      shippingAddress: {},
    },
  });
  const invoice = await tx.taxInvoice.create({
    data: {
      orderId: order.id,
      sellerId: seller.id,
      supplierKey: seller.id,
      totalAmount: 115,
      vatAmount: 15,
      netAmount: 100,
      currency: "SAR",
      invoiceType: "SIMPLIFIED",
      buyerSnapshot: {},
      sellerSnapshot: {},
    },
  });
  const unit = await tx.zatcaUnit.create({
    data: {
      supplierKey: seller.id,
      sellerId: seller.id,
      environment: "SIMULATION",
      serial: "1-Example|2-1.0|3-test",
      commonName: `TEST-${key}`,
      vatNumber: "399999999900003",
      sealedKey: "sealed-test-value",
      csr: "test-csr",
    },
  });
  const documentData = {
    unitId: unit.id,
    taxInvoiceId: invoice.id,
    supplierKey: seller.id,
    documentKey: "INVOICE:1",
    typeCode: "388",
    profile: "SIMPLIFIED" as const,
    number: "INV-000001",
    uuid: randomUUID(),
    icv: 1,
    previousHash: "previous-hash",
    hash: "document-hash",
    signedXml: "<Invoice/>",
    qrCode: "qr",
    model: { kind: "388" },
    netAmount: 100,
    vatAmount: 15,
    totalAmount: 115,
    issuedAt: new Date("2026-12-01T10:00:00.000Z"),
  };
  const document = await tx.zatcaDocument.create({ data: documentData });
  return { key, user, seller, order, invoice, unit, document, documentData };
}

run("ZATCA schema", () => {
  it("accepts the SIMULATION environment and fails closed by default", async () => {
    await inRollback(async (tx) => {
      const { seller, unit, document } = await fixture(tx);
      expect(unit).toMatchObject({ environment: "SIMULATION", status: "KEY_CREATED", lastIcv: 0 });
      expect(document).toMatchObject({ status: "PENDING", attempts: 0, isTest: false });
      const profile = await tx.zatcaTaxProfile.create({
        data: {
          supplierKey: seller.id,
          sellerId: seller.id,
          legalNameEn: "Invented Seller",
          legalNameAr: "بائع تجريبي",
          streetEn: "Example Street",
          buildingNumber: "1234",
          districtEn: "Example District",
          cityEn: "Riyadh",
          postalZone: "12345",
          businessCategory: "Supply activities",
          branchName: "Main",
        },
      });
      expect(profile).toMatchObject({
        vatStatus: "UNKNOWN",
        residency: "UNKNOWN",
        countryCode: "SA",
        autoIssueSimplified: true,
        vatNumber: null,
      });
    });
  });

  // Row triggers do not fire on TRUNCATE. The catalogue is read so that the
  // statement itself is never run.
  it("guards the whole table against TRUNCATE", async () => {
    const rows = await db.$queryRaw<{ tgtype: number }[]>`
      SELECT tgtype FROM pg_trigger
      WHERE tgrelid = '"ZatcaDocument"'::regclass AND tgname = 'zatca_document_no_truncate' AND tgenabled <> 'D'`;
    // 34 = BEFORE (2) + TRUNCATE (32), without the per-row bit (1).
    expect(rows).toEqual([{ tgtype: 34 }]);
  });

  it("never deletes a document", async () => {
    await inRollback(async (tx) => {
      const { document } = await fixture(tx);
      await expect(tx.zatcaDocument.delete({ where: { id: document.id } })).rejects.toThrow(IMMUTABLE);
    });
  });

  it.each<[string, Prisma.ZatcaDocumentUncheckedUpdateInput]>([
    ["id", { id: "another-document" }],
    ["unitId", { unitId: "another-unit" }],
    ["taxInvoiceId", { taxInvoiceId: "another-invoice" }],
    ["supplierKey", { supplierKey: "another-supplier" }],
    ["originalDocumentId", { originalDocumentId: "another-document" }],
    ["hash", { hash: "another-hash" }],
    ["previousHash", { previousHash: "another-hash" }],
    ["signedXml", { signedXml: "<Invoice changed='1'/>" }],
    ["qrCode", { qrCode: "another-qr" }],
    ["model", { model: { kind: "381" } }],
    ["number", { number: "INV-000002" }],
    ["uuid", { uuid: "00000000-0000-4000-8000-000000000000" }],
    ["icv", { icv: 2 }],
    ["documentKey", { documentKey: "INVOICE:2" }],
    ["typeCode", { typeCode: "381" }],
    ["profile", { profile: "STANDARD" }],
    ["netAmount", { netAmount: 101 }],
    ["vatAmount", { vatAmount: 16 }],
    ["totalAmount", { totalAmount: 116 }],
    ["reason", { reason: "rewritten" }],
    ["isTest", { isTest: true }],
    ["issuedById", { issuedById: "someone-else" }],
    ["issuedAt", { issuedAt: new Date("2026-12-02T10:00:00.000Z") }],
  ])("never rewrites %s", async (_column, data) => {
    await inRollback(async (tx) => {
      const { document } = await fixture(tx);
      await expect(tx.zatcaDocument.update({ where: { id: document.id }, data })).rejects.toThrow(IMMUTABLE);
    });
  });

  it("lets the submission columns move", async () => {
    await inRollback(async (tx) => {
      const { document } = await fixture(tx);
      const updated = await tx.zatcaDocument.update({
        where: { id: document.id },
        data: {
          status: "CLEARED",
          attempts: 1,
          nextAttemptAt: new Date("2026-12-01T11:00:00.000Z"),
          leaseUntil: new Date("2026-12-01T10:05:00.000Z"),
          httpStatus: 200,
          response: { clearanceStatus: "CLEARED" },
          clearedXml: "<Invoice cleared='1'/>",
        },
      });
      expect(updated.status).toBe("CLEARED");
      // The cleared XML is stored once; repeating the same bytes is harmless.
      const repeated = await tx.zatcaDocument.update({
        where: { id: document.id },
        data: { clearedXml: "<Invoice cleared='1'/>", attempts: 2 },
      });
      expect(repeated.attempts).toBe(2);
    });
  });

  it.each([
    ["replaced", "<Invoice cleared='2'/>"],
    ["removed", null],
  ])("never lets a stored cleared XML be %s", async (_label, clearedXml) => {
    await inRollback(async (tx) => {
      const { document } = await fixture(tx);
      await tx.zatcaDocument.update({ where: { id: document.id }, data: { clearedXml: "<Invoice cleared='1'/>" } });
      await expect(
        tx.zatcaDocument.update({ where: { id: document.id }, data: { clearedXml } }),
      ).rejects.toThrow(IMMUTABLE);
    });
  });

  it.each(["REPORTED", "CLEARED", "REJECTED"] as const)("never changes the status once it is %s", async (status) => {
    await inRollback(async (tx) => {
      const { document } = await fixture(tx);
      await tx.zatcaDocument.update({ where: { id: document.id }, data: { status } });
      // The rest of the submission record still moves.
      await tx.zatcaDocument.update({
        where: { id: document.id },
        data: { status, attempts: 2, leaseUntil: null, httpStatus: 200, response: { received: true } },
      });
      await expect(
        tx.zatcaDocument.update({ where: { id: document.id }, data: { status: "PENDING" } }),
      ).rejects.toThrow(IMMUTABLE);
    });
  });

  it("lets a unit's counter go forward and never back", async () => {
    await inRollback(async (tx) => {
      const { unit } = await fixture(tx);
      await tx.zatcaUnit.update({ where: { id: unit.id }, data: { lastIcv: 5, lastHash: "hash-5" } });
      await tx.zatcaUnit.update({ where: { id: unit.id }, data: { lastIcv: 5, lastError: "retry" } });
      await expect(tx.zatcaUnit.update({ where: { id: unit.id }, data: { lastIcv: 4 } })).rejects.toThrow(
        /zatca_unit_counter/,
      );
    });
  });

  it.each([["another-hash"], [null]])("never replaces the last hash with %s while the counter stays", async (lastHash) => {
    await inRollback(async (tx) => {
      const { unit } = await fixture(tx);
      await tx.zatcaUnit.update({ where: { id: unit.id }, data: { lastIcv: 5, lastHash: "hash-5" } });
      await expect(tx.zatcaUnit.update({ where: { id: unit.id }, data: { lastHash } })).rejects.toThrow(
        /zatca_unit_counter/,
      );
    });
  });

  it.each<[string, Partial<Prisma.ZatcaDocumentUncheckedCreateInput>, string[]]>([
    ["counter value of a unit", { number: "INV-000002", documentKey: "INVOICE:2" }, ["unitId", "icv"]],
    ["invoice number of a supplier", { icv: 2, documentKey: "INVOICE:2" }, ["supplierKey", "number"]],
    ["document of a tax invoice", { icv: 2, number: "INV-000002" }, ["taxInvoiceId", "documentKey"]],
  ])("never issues the same %s twice", async (_label, changes, target) => {
    await inRollback(async (tx) => {
      const { documentData } = await fixture(tx);
      await expect(
        tx.zatcaDocument.create({ data: { ...documentData, ...changes, uuid: randomUUID() } }),
      ).rejects.toMatchObject({ code: "P2002", meta: { target } });
    });
  });

  it("keeps one unit per supplier and environment", async () => {
    await inRollback(async (tx) => {
      const { unit } = await fixture(tx);
      const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...copy } = unit;
      await expect(tx.zatcaUnit.create({ data: copy })).rejects.toMatchObject({
        code: "P2002",
        meta: { target: ["supplierKey", "environment"] },
      });
    });
  });

  it("keeps one tax invoice per order and supplier, without touching rows that have no supplier key", async () => {
    await inRollback(async (tx) => {
      const { order, invoice, seller } = await fixture(tx);
      const other = {
        orderId: order.id,
        totalAmount: invoice.totalAmount,
        vatAmount: invoice.vatAmount,
        netAmount: invoice.netAmount,
        currency: invoice.currency,
        invoiceType: invoice.invoiceType,
        buyerSnapshot: {},
        sellerSnapshot: {},
      };
      // Rows written by the previous release carry no supplier key.
      await tx.taxInvoice.create({ data: other });
      await tx.taxInvoice.create({ data: other });
      await expect(tx.taxInvoice.create({ data: { ...other, supplierKey: seller.id } })).rejects.toMatchObject({
        code: "P2002",
        meta: { target: ["orderId", "supplierKey"] },
      });
    });
  });

  it("does not let an order deletion take an issued document with it", async () => {
    await inRollback(async (tx) => {
      const { order } = await fixture(tx);
      await expect(tx.order.delete({ where: { id: order.id } })).rejects.toMatchObject({ code: "P2003" });
    });
  });
});
