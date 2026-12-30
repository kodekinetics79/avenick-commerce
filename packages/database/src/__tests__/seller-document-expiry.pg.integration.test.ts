import { beforeAll, describe, expect, it } from "vitest";
import {
  db,
  recordSellerDocument, reviewDocument, evaluateSellerApprovalEvidence,
  listApprovedLicencesMissingExpiry, DocumentExpiryRequiredError,
} from "../index";
import { integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const stamp = `seller-doc-expiry-${Date.now()}`;

async function user(tag: string, role: "CONSUMER" | "SELLER_OWNER" | "ADMIN") {
  return db.user.create({ data: { email: `${stamp}-${tag}@example.test`, firstName: "Expiry", lastName: tag, role, status: "ACTIVE" } });
}
async function sellerFor(tag: string) {
  const owner = await user(tag, "SELLER_OWNER");
  const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: `${stamp}-${tag}`, crNumber: `${stamp}-${tag}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
  return { owner, seller };
}

run("seller document expiry", () => {
  let adminId = "";
  beforeAll(async () => { adminId = (await user("admin", "ADMIN")).id; });

  describe.each(["TRADE_LICENSE"] as const)("%s without expiry", (type) => {
    it(`an approved ${type} with no expiry date does not stay valid forever`, async () => {
      const { owner, seller } = await sellerFor(`forever-${type}`);
      let refused = "";
      try {
        const doc = await recordSellerDocument({
          sellerId: seller.id, actorId: owner.id, type,
          fileKey: `private/sellers/${seller.id}/documents/licence-0123456789ab.pdf`, fileName: "licence.pdf",
        });
        await reviewDocument((doc as { id: string }).id, "APPROVED", adminId);
      } catch (error) { refused = (error as Error).message; }
      const documents = await db.sellerDocument.findMany({ where: { sellerId: seller.id } });
      const approved = documents.filter((d) => d.status === "APPROVED");
      if (!approved.length) { expect(refused).toMatch(/expir/i); return; }
      const inTenYears = new Date(Date.now() + 10 * 365 * 86_400_000);
      const { evidenceIds } = evaluateSellerApprovalEvidence(
        { ownerStatus: "ACTIVE", vatNumber: "100000000000003", documents } as never, inTenYears);
      expect({ expiryDate: approved[0]!.expiryDate, stillAcceptedInTenYears: evidenceIds.includes(approved[0]!.id) })
        .toMatchObject({ stillAcceptedInTenYears: false });
    });
  });

  const key = (sellerId: string, name: string) => `private/sellers/${sellerId}/documents/${name}-0123456789ab.pdf`;
  /** A licence row as it can already exist in the database: filed or approved without a date. */
  const legacyRow = (sellerId: string, type: "TRADE_LICENSE" | "VAT_CERTIFICATE", status: "PENDING_REVIEW" | "APPROVED") =>
    db.sellerDocument.create({
      data: {
        sellerId, type, status, fileName: `${type}.pdf`, fileUrl: key(sellerId, "legacy"),
        ...(status === "APPROVED" ? { reviewedBy: adminId, reviewedAt: new Date() } : {}),
      },
    });

  it("refuses to file a trade licence without an expiry date, but not a VAT certificate", async () => {
    const { owner, seller } = await sellerFor("file");
    const file = { sellerId: seller.id, actorId: owner.id, fileName: "file.pdf" };
    await expect(recordSellerDocument({ ...file, type: "TRADE_LICENSE", fileKey: key(seller.id, "licence") }))
      .rejects.toThrow(/expiry date/);
    await expect(recordSellerDocument({ ...file, type: "VAT_CERTIFICATE", fileKey: key(seller.id, "vat") }))
      .resolves.toMatchObject({ status: "PENDING_REVIEW" });
    expect(await db.sellerDocument.count({ where: { sellerId: seller.id, type: "TRADE_LICENSE" } })).toBe(0);
  });

  it("refuses to approve a pending licence with no expiry date and leaves it rejectable", async () => {
    const { seller } = await sellerFor("approve");
    const doc = await legacyRow(seller.id, "TRADE_LICENSE", "PENDING_REVIEW");
    await expect(reviewDocument(doc.id, "APPROVED", adminId)).rejects.toThrow(DocumentExpiryRequiredError);
    await expect(db.sellerDocument.findUniqueOrThrow({ where: { id: doc.id } }))
      .resolves.toMatchObject({ status: "PENDING_REVIEW", reviewedAt: null });
    await expect(reviewDocument(doc.id, "REJECTED", adminId, "Upload it with its expiry date"))
      .resolves.toMatchObject({ status: "REJECTED" });
  });

  it("stops an already-approved undated licence counting and flags it, without delisting the seller", async () => {
    const { seller } = await sellerFor("flag");
    const licence = await legacyRow(seller.id, "TRADE_LICENSE", "APPROVED");
    const vat = await legacyRow(seller.id, "VAT_CERTIFICATE", "APPROVED");
    const evidence = evaluateSellerApprovalEvidence(
      { ownerStatus: "ACTIVE", ownerDeletedAt: null, sellerDeletedAt: null, vatNumber: "100000000000003", documents: [licence, vat] });
    expect(evidence.evidenceIds).toEqual([vat.id]);
    expect(evidence.problems).toContain("Trade License has no expiry date on file; a copy with its expiry date is required");

    const flagged = await listApprovedLicencesMissingExpiry();
    expect(flagged.map((row) => row.id)).toContain(licence.id);
    expect(flagged.map((row) => row.id)).not.toContain(vat.id);
    expect(flagged.find((row) => row.id === licence.id)?.seller).toMatchObject({ id: seller.id });
    await expect(db.sellerProfile.findUniqueOrThrow({ where: { id: seller.id } })).resolves.toMatchObject({ status: "ACTIVE" });
  });
});
