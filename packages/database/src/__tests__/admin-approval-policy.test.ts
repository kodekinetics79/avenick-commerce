import { describe, expect, it } from "vitest";
import {
  CompanyStatusDecisionError,
  evaluateCompanyStatusDecision,
  evaluateProductApprovalEvidence,
  evaluateSellerApprovalEvidence,
} from "../services/admin";

const now = new Date("2026-12-05T12:00:00.000Z");

const approvedDocument = (id: string, type: string) => ({
  id,
  type,
  status: "APPROVED",
  expiryDate: new Date("2027-12-05T12:00:00.000Z"),
  reviewedAt: new Date("2026-12-04T12:00:00.000Z"),
  reviewedBy: "admin-reviewer",
});

describe("seller approval evidence policy", () => {
  it("requires the active owner identity and the applicable approved, reviewed, unexpired documents", () => {
    const result = evaluateSellerApprovalEvidence({
      sellerDeletedAt: null,
      ownerStatus: "SUSPENDED",
      ownerDeletedAt: null,
      vatNumber: "VAT-1",
      documents: [
        approvedDocument("cr", "COMMERCIAL_REGISTRATION"),
        { ...approvedDocument("trade", "TRADE_LICENSE"), expiryDate: new Date("2026-12-05T11:59:59.000Z") },
      ],
    }, now);

    expect(result.problems).toEqual([
      "The seller owner account must be active",
      "Trade License must be approved, reviewed, and unexpired",
      "VAT Certificate must be approved, reviewed, and unexpired",
    ]);
    expect(result.evidenceIds).toEqual(["cr"]);
  });

  it("accepts the complete applicable evidence set and returns its immutable record IDs", () => {
    const result = evaluateSellerApprovalEvidence({
      sellerDeletedAt: null,
      ownerStatus: "ACTIVE",
      ownerDeletedAt: null,
      vatNumber: "VAT-1",
      documents: [
        approvedDocument("cr", "COMMERCIAL_REGISTRATION"),
        approvedDocument("trade", "TRADE_LICENSE"),
        approvedDocument("vat", "VAT_CERTIFICATE"),
      ],
    }, now);

    expect(result).toEqual({ problems: [], evidenceIds: ["cr", "trade", "vat"] });
  });
});

describe("buyer-company status policy", () => {
  const verifiedEvidence = [
    {
      id: "company-cr",
      type: "COMMERCIAL_REGISTRATION",
      status: "APPROVED",
      expiresOn: new Date("2027-12-05T12:00:00.000Z"),
      reviewedAt: new Date("2026-12-04T12:00:00.000Z"),
      reviewedById: "admin-reviewer",
    },
  ];

  it("refuses arbitrary rejected-to-active activation", () => {
    expect(() => evaluateCompanyStatusDecision({
      currentStatus: "REJECTED",
      nextStatus: "ACTIVE",
      reason: undefined,
      submittedAt: now,
      verifiedAt: null,
      vatNumber: null,
      documents: verifiedEvidence,
      actorId: "admin-1",
    }, now)).toThrowError(CompanyStatusDecisionError);
  });

  it.each(["REJECTED", "INFO_REQUESTED", "SUSPENDED"] as const)(
    "requires a reason for %s",
    (nextStatus) => {
      expect(() => evaluateCompanyStatusDecision({
        currentStatus: nextStatus === "SUSPENDED" ? "ACTIVE" : "PENDING_VERIFICATION",
        nextStatus,
        reason: "   ",
        submittedAt: now,
        verifiedAt: nextStatus === "SUSPENDED" ? now : null,
        vatNumber: null,
        documents: verifiedEvidence,
        actorId: "admin-1",
      }, now)).toThrow(/reason is required/i);
    },
  );

  it("stamps verification fields only after submitted evidence is complete", () => {
    const decision = evaluateCompanyStatusDecision({
      currentStatus: "PENDING_VERIFICATION",
      nextStatus: "ACTIVE",
      reason: undefined,
      submittedAt: new Date("2026-12-01T00:00:00.000Z"),
      verifiedAt: null,
      vatNumber: null,
      documents: verifiedEvidence,
      actorId: "admin-1",
    }, now);

    expect(decision.data).toEqual({
      status: "ACTIVE",
      verifiedAt: now,
      verifiedById: "admin-1",
      reviewNotes: null,
    });
    expect(decision.evidenceIds).toEqual(["company-cr"]);
  });
});

describe("product approval evidence policy", () => {
  it("refuses an inactive seller, no primary image, no positive active price, and open blocking issues", () => {
    const result = evaluateProductApprovalEvidence({
      sellerStatus: "SUSPENDED",
      sellerDeletedAt: null,
      primaryImageIds: [],
      activePrices: [{ id: "zero", price: 0 }],
      blockingIssues: [{ id: "issue-1", issueType: "NO_PRICE" }],
      compliance: [],
    }, now);

    expect(result.problems).toEqual([
      "The seller must be active",
      "A primary product image is required",
      "At least one positive active product price is required",
      "Resolve blocking product issue NO_PRICE before approval",
    ]);
  });

  it("accepts a complete minimum listing and cites valid compliance evidence when present", () => {
    const result = evaluateProductApprovalEvidence({
      sellerStatus: "ACTIVE",
      sellerDeletedAt: null,
      primaryImageIds: ["image-1"],
      activePrices: [{ id: "price-1", price: 125 }],
      blockingIssues: [],
      compliance: [{
        id: "compliance-1",
        type: "SASO_CERTIFICATE",
        status: "APPROVED",
        validUntil: new Date("2027-12-05T12:00:00.000Z"),
        reviewedAt: new Date("2026-12-04T12:00:00.000Z"),
      }, {
        id: "compliance-renewal",
        type: "SASO_CERTIFICATE",
        status: "PENDING_REVIEW",
        validUntil: new Date("2028-12-05T12:00:00.000Z"),
        reviewedAt: null,
      }],
    }, now);

    expect(result).toEqual({ problems: [], evidenceIds: ["compliance-1"] });
  });
});
