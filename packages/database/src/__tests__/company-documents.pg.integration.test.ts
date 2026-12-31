import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPresignedUpload } from "@avenick/utils/browser-upload-policy";
import { db } from "../index";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { setCompanyStatus, DocumentNotPendingError } from "../services/admin";
import {
  companyDocumentKeyPrefix,
  findCompanyDocumentAccount,
  findCompanyDocumentForOwner,
  findCompanyDocumentForReview,
  listCompanyDocuments,
  missingCompanyDocumentTypes,
  recordCompanyDocument,
  reviewCompanyDocument,
} from "../services/company-documents";
import { SUPERSEDED_REJECTION_REASON } from "../services/seller-documents";

/**
 * Buyer-company verification evidence against a real Postgres.
 *
 * setCompanyStatus activates a company only on approved, reviewed, unexpired
 * CompanyDocument rows. Before this service nothing could create or review one,
 * so no business account could ever be activated.
 */
const run = integrationSuite();
const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

const users: string[] = [];
const companies: string[] = [];
let platformAdminId = "", ownerId = "", buyerId = "", otherOwnerId = "";
let companyId = "", otherCompanyId = "";

async function user(label: string, role: "ADMIN" | "CONSUMER" = "CONSUMER") {
  const row = await db.user.create({
    data: { email: `company-docs-${label}-${stamp}@test.invalid`, firstName: "Company", lastName: label, role, status: "ACTIVE" },
  });
  users.push(row.id);
  return row.id;
}

/** The rows /api/auth/register/business writes: no submittedAt. */
async function registeredCompany(label: string, adminUserId: string, vatNumber: string | null) {
  const row = await db.company.create({
    data: {
      nameEn: `Company docs ${label} ${stamp}`,
      crNumber: `CD-${label}-${stamp}`,
      vatNumber,
      industry: "OTHER",
      size: "SMALL",
      country: "AE",
      city: "Dubai",
      status: "PENDING_VERIFICATION",
      members: { create: { userId: adminUserId, role: "COMPANY_ADMIN" } },
    },
  });
  companies.push(row.id);
  return row.id;
}

function documentKey(forCompanyId: string, ext = "pdf"): string {
  const hex = Math.floor(Math.random() * 0xffffffffffff).toString(16).padStart(12, "0");
  return `${companyDocumentKeyPrefix(forCompanyId)}doc${Date.now().toString(36)}-${hex}.${ext}`;
}

function upload(type: "COMMERCIAL_REGISTRATION" | "VAT_CERTIFICATE", over: Partial<Parameters<typeof recordCompanyDocument>[0]> = {}) {
  return recordCompanyDocument({
    companyId,
    actorId: ownerId,
    type,
    fileKey: documentKey(companyId),
    fileName: `${type.toLowerCase()}.pdf`,
    fileSize: 1234,
    mimeType: "application/pdf",
    ...over,
  });
}

const activate = () => setCompanyStatus({ companyId, status: "ACTIVE", actorId: platformAdminId });

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  platformAdminId = await user("platform-admin", "ADMIN");
  ownerId = await user("owner");
  buyerId = await user("buyer");
  otherOwnerId = await user("other-owner");
  companyId = await registeredCompany("A", ownerId, `VAT-A-${stamp}`);
  otherCompanyId = await registeredCompany("B", otherOwnerId, null);
  await db.companyMember.create({ data: { userId: buyerId, companyId, role: "COMPANY_BUYER" } });
});

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { companyId: { in: companies } }] } });
  await db.companyDocument.deleteMany({ where: { companyId: { in: companies } } });
  await db.companyMember.deleteMany({ where: { companyId: { in: companies } } });
  await db.company.deleteMany({ where: { id: { in: companies } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
});

run("buyer company verification documents", () => {
  let crId = "", vatId = "";

  it("takes a registered company to ACTIVE through upload, review and activation", async () => {
    await expect(activate()).rejects.toThrow();

    // The key is the one the real presigner mints for this company.
    Object.assign(process.env, { S3_ENDPOINT: "http://localhost:9000", S3_BUCKET: "b", S3_ACCESS_KEY: "k", S3_SECRET_KEY: "s" });
    const grant = createPresignedUpload({
      principal: { kind: "company", companyId },
      purpose: "company-document",
      filename: "cr.pdf",
      contentType: "application/pdf",
      size: 1234,
    });
    if (!grant.ok) throw new Error(grant.error);

    const cr = await upload("COMMERCIAL_REGISTRATION", { fileKey: grant.upload.key });
    const expiryDate = inDays(90);
    const vat = await upload("VAT_CERTIFICATE", { expiryDate });
    [crId, vatId] = [cr.id, vat.id];
    expect(cr.status).toBe("PENDING_REVIEW");
    expect((await db.company.findUniqueOrThrow({ where: { id: companyId } })).submittedAt).not.toBeNull();
    expect((await db.companyDocument.findUniqueOrThrow({ where: { id: vatId } })).expiresOn?.getTime()).toBe(expiryDate.getTime());

    // Uploaded is not approved.
    await expect(activate()).rejects.toThrow(/approved, reviewed/i);

    await reviewCompanyDocument(crId, "APPROVED", platformAdminId);
    await expect(activate()).rejects.toThrow(/VAT Certificate/);
    await reviewCompanyDocument(vatId, "APPROVED", platformAdminId);

    const reviewed = await db.companyDocument.findUniqueOrThrow({ where: { id: crId } });
    expect(reviewed.reviewedById).toBe(platformAdminId);
    expect(reviewed.reviewedAt).not.toBeNull();
    expect(await db.auditLog.count({ where: { entityType: "CompanyDocument", entityId: crId, actorId: platformAdminId, companyId } })).toBe(1);

    await expect(activate()).resolves.toMatchObject({ status: "ACTIVE" });
  });

  it("lets only the owning company's administrator file, list and open documents", async () => {
    for (const actorId of [buyerId, otherOwnerId, platformAdminId]) {
      await expect(upload("COMMERCIAL_REGISTRATION", { actorId })).rejects.toThrow(/company's administrator/i);
      await expect(listCompanyDocuments(companyId, actorId)).rejects.toThrow(/company's administrator/i);
      expect(await findCompanyDocumentForOwner(crId, actorId)).toBeNull();
    }
    expect(await findCompanyDocumentAccount(buyerId)).toBeNull();
    expect((await findCompanyDocumentForOwner(crId, ownerId))?.companyId).toBe(companyId);
    expect((await listCompanyDocuments(companyId, ownerId)).map((row) => row.id).sort()).toEqual([crId, vatId].sort());
  });

  it("refuses a key outside the company's own namespace", async () => {
    for (const fileKey of [
      documentKey(otherCompanyId),
      `private/users/${ownerId}/messages/upload-aabbccddeeff.pdf`,
      `${companyDocumentKeyPrefix(companyId)}../x.pdf`,
      "https://evil.example/cr.pdf",
    ]) {
      await expect(upload("COMMERCIAL_REGISTRATION", { fileKey })).rejects.toThrow(/only files uploaded/i);
    }
  });

  it("lets only a platform admin open for review and decide", async () => {
    const pending = await upload("COMMERCIAL_REGISTRATION");
    for (const actorId of [ownerId, buyerId, otherOwnerId]) {
      await expect(reviewCompanyDocument(pending.id, "APPROVED", actorId)).rejects.toThrow(/admin authority/i);
      await expect(findCompanyDocumentForReview(pending.id, actorId)).rejects.toThrow(/admin authority/i);
    }
    expect((await findCompanyDocumentForReview(pending.id, platformAdminId))?.companyId).toBe(companyId);
    expect((await db.companyDocument.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("PENDING_REVIEW");
  });

  it("records a rejection reason, keeps the approved row, and replaces it on an approved re-upload", async () => {
    const first = await db.companyDocument.findFirstOrThrow({ where: { companyId, type: "COMMERCIAL_REGISTRATION", status: "PENDING_REVIEW" } });
    await expect(reviewCompanyDocument(first.id, "REJECTED", platformAdminId, "  ")).rejects.toThrow(/reason/i);
    await reviewCompanyDocument(first.id, "REJECTED", platformAdminId, "The scan is unreadable");
    expect((await listCompanyDocuments(companyId, ownerId)).find((row) => row.id === first.id)).toMatchObject({
      status: "REJECTED",
      rejectionReason: "The scan is unreadable",
    });
    await expect(reviewCompanyDocument(first.id, "APPROVED", platformAdminId)).rejects.toThrow(DocumentNotPendingError);

    const second = await upload("COMMERCIAL_REGISTRATION");
    const third = await upload("COMMERCIAL_REGISTRATION");
    expect(third.supersededIds).toEqual([second.id]);
    expect((await db.companyDocument.findUniqueOrThrow({ where: { id: crId } })).status).toBe("APPROVED");

    await reviewCompanyDocument(third.id, "APPROVED", platformAdminId);
    expect(await db.companyDocument.findUniqueOrThrow({ where: { id: crId } })).toMatchObject({
      status: "REJECTED",
      rejectionReason: SUPERSEDED_REJECTION_REASON,
    });
  });

  it("refuses types the gate does not ask for and companies closed to filing", async () => {
    await expect(upload("COMMERCIAL_REGISTRATION", { type: "OTHER" })).rejects.toThrow(/document type/i);
    await db.company.update({ where: { id: otherCompanyId }, data: { status: "REJECTED" } });
    await expect(
      upload("COMMERCIAL_REGISTRATION", { companyId: otherCompanyId, actorId: otherOwnerId, fileKey: documentKey(otherCompanyId) }),
    ).rejects.toThrow(/company's administrator/i);
  });

  it("does not mark an information-requested company as submitted", async () => {
    await db.company.update({ where: { id: otherCompanyId }, data: { status: "INFO_REQUESTED" } });
    await upload("COMMERCIAL_REGISTRATION", { companyId: otherCompanyId, actorId: otherOwnerId, fileKey: documentKey(otherCompanyId) });
    expect((await db.company.findUniqueOrThrow({ where: { id: otherCompanyId } })).submittedAt).toBeNull();
  });
});

describe("what a company still has to file", () => {
  it("counts a pending or in-date approved row, not a refused or expired one", () => {
    const row = (status: "PENDING_REVIEW" | "APPROVED" | "REJECTED", expiresOn: Date | null = null) => ({
      type: "COMMERCIAL_REGISTRATION" as const,
      status,
      expiresOn,
    });
    expect(missingCompanyDocumentTypes(null, [])).toEqual(["COMMERCIAL_REGISTRATION"]);
    expect(missingCompanyDocumentTypes("VAT1", [row("PENDING_REVIEW")])).toEqual(["VAT_CERTIFICATE"]);
    expect(missingCompanyDocumentTypes("  ", [row("APPROVED", inDays(1))])).toEqual([]);
    expect(missingCompanyDocumentTypes(null, [row("APPROVED", inDays(-1)), row("REJECTED")])).toEqual(["COMMERCIAL_REGISTRATION"]);
  });
});

describe("company document key namespace", () => {
  it("is per company", () => {
    expect(companyDocumentKeyPrefix("abc")).toBe("private/companies/abc/documents/");
  });
});
