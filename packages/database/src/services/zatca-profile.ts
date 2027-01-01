/**
 * Who is the supplier on a tax document, and whether their details are complete
 * enough to name them on one. Missing data is reported, never filled in.
 *
 * Callers authorise: only the supplier themselves, or an admin, may save a
 * profile. verifyTaxProfile checks the admin itself.
 */
import { Prisma, type ZatcaTaxProfile } from "@prisma/client";
import { db } from "../client";
import { requireCurrentAdminActor, requireCurrentSellerActor } from "./checkout-invariants";
import { reconcileSellerCreditNotes } from "./zatca-issuance";
import { redraftSellerOrders, supplierHoldReason } from "./zatca-invoices";

/** The platform's own supplier key; every other key is a seller id. */
export const PLATFORM_SUPPLIER_KEY = "PLATFORM";

/**
 * The row for one seller's goods that the platform must invoice after its own
 * invoice for the order is signed. Rows are keyed by this; the platform signs them.
 */
export const lateSupplyKey = (sellerId: string) => `${PLATFORM_SUPPLIER_KEY}:${sellerId}`;

/** Whose profile, unit and chain serve a row with this supplier key. */
export const issuerKey = (supplierKey: string) =>
  supplierKey.startsWith(`${PLATFORM_SUPPLIER_KEY}:`) ? PLATFORM_SUPPLIER_KEY : supplierKey;

export type Issue = { field: string; message: string };

export class ZatcaError extends Error {
  constructor(
    public readonly code: "NOT_FOUND" | "NOT_READY" | "INVALID" | "CONFLICT",
    message: string,
    public readonly issues: Issue[] = [],
  ) {
    super(message);
    this.name = "ZatcaError";
  }
}

/** All of an error that may be logged: its message can quote what was being worked on. */
export function errorTag(error: unknown): string {
  if (!(error instanceof Error)) return "UnknownError";
  const { code } = error as { code?: unknown };
  return typeof code === "string" ? `${error.name} ${code}` : error.name;
}

type RequiredText =
  | "legalNameEn"
  | "legalNameAr"
  | "streetEn"
  | "buildingNumber"
  | "districtEn"
  | "cityEn"
  | "postalZone"
  | "businessCategory"
  | "branchName";
type NullableText =
  | "vatNumber"
  | "idScheme"
  | "idNumber"
  | "streetAr"
  | "additionalStreet"
  | "plotIdentification"
  | "districtAr"
  | "cityAr"
  | "region"
  | "paymentTerms"
  | "bankDetails"
  | "footerNote"
  | "logoUrl";
type Defaulted = "vatStatus" | "residency" | "countryCode" | "autoIssueSimplified";

/** The editable columns. An omitted optional field is left as it is. */
export type TaxProfileInput = Pick<ZatcaTaxProfile, RequiredText> &
  Partial<Pick<ZatcaTaxProfile, NullableText | Defaulted>> & {
    /** The seller lets the platform issue its invoices. The time is recorded here, not taken from the caller. */
    thirdPartyAccepted?: boolean;
  };

const REQUIRED_TEXT: RequiredText[] = [
  "legalNameEn",
  "legalNameAr",
  "streetEn",
  "buildingNumber",
  "districtEn",
  "cityEn",
  "postalZone",
  "businessCategory",
  "branchName",
];
const NULLABLE_TEXT: NullableText[] = [
  "vatNumber",
  "idScheme",
  "idNumber",
  "streetAr",
  "additionalStreet",
  "plotIdentification",
  "districtAr",
  "cityAr",
  "region",
  "paymentTerms",
  "bankDetails",
  "footerNote",
  "logoUrl",
];

/** What the audit trail names when it differs. Names only, so that bank details are never copied into it. */
const AUDITED = [
  ...REQUIRED_TEXT,
  ...NULLABLE_TEXT,
  "vatStatus",
  "residency",
  "countryCode",
  "autoIssueSimplified",
  "thirdPartyAcceptedAt",
] as const;

/** The VAT number and who had let the platform bill, as the trail keeps them on both sides of a change. */
const trail = (profile: ZatcaTaxProfile) => ({
  vatNumber: profile.vatNumber,
  thirdPartyAcceptedAt: profile.thirdPartyAcceptedAt?.toISOString() ?? null,
  thirdPartyAcceptedById: profile.thirdPartyAcceptedById,
});

/** Only the known columns, trimmed; a blank optional field is stored as empty. */
function columns(input: TaxProfileInput) {
  const data: Record<string, string | boolean | Date | null> = {};
  for (const name of REQUIRED_TEXT) data[name] = String(input[name] ?? "").trim();
  for (const name of NULLABLE_TEXT) {
    const value = input[name];
    if (value !== undefined) data[name] = value?.trim() || null;
  }
  if (input.vatStatus !== undefined) data.vatStatus = input.vatStatus;
  if (input.residency !== undefined) data.residency = input.residency;
  if (input.countryCode !== undefined) data.countryCode = input.countryCode.trim().toUpperCase();
  if (input.autoIssueSimplified !== undefined) data.autoIssueSimplified = input.autoIssueSimplified;
  return data as Omit<TaxProfileInput, "thirdPartyAccepted">;
}

const lockProfile = (tx: Pick<Prisma.TransactionClient, "$executeRaw">, supplierKey: string) =>
  tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`zatca-profile:${supplierKey}`}))`);

export function getTaxProfile(supplierKey: string): Promise<ZatcaTaxProfile | null> {
  return db.zatcaTaxProfile.findUnique({ where: { supplierKey: issuerKey(supplierKey) } });
}

export async function saveTaxProfile(
  supplierKey: string,
  input: TaxProfileInput,
  actorId: string,
): Promise<{ profile: ZatcaTaxProfile; issues: Issue[]; noteIds: string[] }> {
  const data = columns(input);
  const sellerId = supplierKey === PLATFORM_SUPPLIER_KEY ? null : supplierKey;
  const { profile, before } = await db.$transaction(async (tx) => {
    // The portal checked before entering the action; legal tax identity and
    // consent still need the actor's authority proved inside this transaction.
    // Platform settings are admin-only. A seller setting can be saved only by
    // the current owner of that exact seller, which is stricter than the staff
    // settings.manage grant used to reach the seller portal.
    if (sellerId) {
      await requireCurrentSellerActor(tx, actorId, sellerId, "settings.manage");
      const owner = await tx.sellerProfile.findFirst({
        where: { id: sellerId, userId: actorId, deletedAt: null },
        select: { id: true },
      });
      if (!owner) throw new Error("Current seller owner authority is required");
    } else {
      await requireCurrentAdminActor(tx, actorId);
    }
    await lockProfile(tx, supplierKey);
    const existing = await tx.zatcaTaxProfile.findUnique({ where: { supplierKey } });
    // An admin checked these three; a change to any of them needs a new check.
    const unverify =
      !!existing &&
      (["vatStatus", "residency", "vatNumber"] as const).some(
        (name) => data[name] !== undefined && data[name] !== existing[name],
      );

    // The first acceptance and who gave it are kept until it is withdrawn.
    const accepted = input.thirdPartyAccepted;
    const acceptance =
      accepted === undefined || accepted === !!existing?.thirdPartyAcceptedAt
        ? {}
        : { thirdPartyAcceptedAt: accepted ? new Date() : null, thirdPartyAcceptedById: accepted ? actorId : null };

    const saved = await tx.zatcaTaxProfile.upsert({
      where: { supplierKey },
      create: { ...data, ...acceptance, supplierKey, sellerId },
      update: { ...data, ...acceptance, ...(unverify ? { verifiedAt: null, verifiedById: null } : {}) },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        sellerId,
        entityType: "ZatcaTaxProfile",
        entityId: saved.id,
        action: existing ? "UPDATE" : "CREATE",
        ...(existing ? { before: trail(existing) } : {}),
        after: {
          supplierKey,
          vatStatus: saved.vatStatus,
          residency: saved.residency,
          verified: !!saved.verifiedAt,
          changed: AUDITED.filter((name) => String(existing?.[name] ?? "") !== String(saved[name] ?? "")),
          ...trail(saved),
        },
      },
    });
    return { profile: saved, before: existing };
  });
  // A different answer can move a held draft to another supplier.
  if (sellerId && supplierHoldReason(supplierKey, before) !== supplierHoldReason(supplierKey, profile)) {
    await redraftSellerOrders(sellerId);
  }
  // Credit notes that waited for this consent can be signed now.
  const noteIds =
    sellerId && !before?.thirdPartyAcceptedAt && profile.thirdPartyAcceptedAt
      ? await reconcileSellerCreditNotes(sellerId)
      : [];
  return { profile, issues: profileIssues(profile), noteIds };
}

const ARABIC_LETTER = /(?=\p{Script=Arabic})\p{L}/u;
export const hasArabic = (value: string | null | undefined): boolean => ARABIC_LETTER.test(value ?? "");

/** ZATCA's QR cannot carry a longer seller name. */
const MAX_NAME_BYTES = 360;
const ID_SCHEMES = ["CRN", "MOM", "MLS", "SAG", "OTH", "700"];

/** Every reason this profile is incomplete. Empty means complete. */
export function profileIssues(profile: ZatcaTaxProfile | null): Issue[] {
  if (!profile) return [{ field: "profile", message: "The supplier has no tax profile" }];
  const issues: Issue[] = [];
  const report = (field: string, message: string) => issues.push({ field, message });

  const text = (field: keyof ZatcaTaxProfile, arabic: boolean, fits: (value: string) => boolean, limit: string) => {
    const value = ((profile[field] as string | null) ?? "").trim();
    if (!value) report(field, "Required");
    else if (arabic && !hasArabic(value)) report(field, "Must be written in Arabic");
    else if (!fits(value)) report(field, limit);
  };
  const name = (field: "legalNameEn" | "legalNameAr", arabic: boolean) =>
    text(field, arabic, (value) => Buffer.byteLength(value, "utf8") <= MAX_NAME_BYTES, `Must be at most ${MAX_NAME_BYTES} bytes in UTF-8`);
  const line = (field: keyof ZatcaTaxProfile, arabic = false) =>
    text(field, arabic, (value) => value.length <= 127, "Must be at most 127 characters");
  const format = (field: keyof ZatcaTaxProfile, pattern: RegExp, message: string) =>
    text(field, false, (value) => pattern.test(value), message);

  if (profile.vatStatus === "UNKNOWN") report("vatStatus", "Say whether the supplier is registered for VAT");
  if (profile.residency === "UNKNOWN") report("residency", "Say whether the supplier is resident in Saudi Arabia");
  name("legalNameEn", false);
  name("legalNameAr", true);
  line("streetEn");
  line("streetAr", true);
  line("districtEn");
  line("districtAr", true);
  line("cityEn");
  line("cityAr", true);
  line("businessCategory");
  line("branchName");
  if (profile.residency !== "NON_RESIDENT") {
    format("buildingNumber", /^\d{4}$/, "Must be 4 digits");
    format("plotIdentification", /^\d{4}$/, "Must be 4 digits");
    format("postalZone", /^\d{5}$/, "Must be 5 digits");
    if (profile.countryCode !== "SA") report("countryCode", "Must be SA");
  }
  // An unregistered supplier is never named as the seller, so needs no VAT number or ID.
  const registrable = profile.vatStatus !== "NOT_REGISTERED";
  if (profile.vatStatus === "REGISTERED") {
    format("vatNumber", /^3\d{13}3$/, "Must be 15 digits, starting and ending with 3");
  }
  if (registrable || profile.idScheme || profile.idNumber) {
    if (!ID_SCHEMES.includes(profile.idScheme ?? "")) report("idScheme", `Must be one of ${ID_SCHEMES.join(", ")}`);
    if (profile.idScheme === "CRN") format("idNumber", /^\d{10}$/, "A commercial registration number is 10 digits");
    else if (profile.idScheme === "700") format("idNumber", /^7\d{9}$/, "A 700 number is 10 digits starting with 7");
    else format("idNumber", /^[A-Za-z0-9]{1,15}$/, "Letters and digits only, up to 15");
  }
  return issues;
}

/** `seen` is the `updatedAt` of the answers the administrator read: later ones need another look. */
export async function verifyTaxProfile(supplierKey: string, adminId: string, seen?: Date): Promise<void> {
  await db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, adminId);
    await lockProfile(tx, supplierKey);
    const profile = await tx.zatcaTaxProfile.findUnique({ where: { supplierKey } });
    if (!profile) throw new ZatcaError("NOT_FOUND", "Tax profile not found");
    if (seen && profile.updatedAt.getTime() !== seen.getTime()) {
      throw new ZatcaError("CONFLICT", "The tax profile changed after it was shown; check it again");
    }
    const issues = profileIssues(profile);
    if (issues.length) throw new ZatcaError("INVALID", "The tax profile is incomplete", issues);
    await tx.zatcaTaxProfile.update({ where: { supplierKey }, data: { verifiedAt: new Date(), verifiedById: adminId } });
    await tx.auditLog.create({
      data: {
        actorId: adminId,
        sellerId: profile.sellerId,
        entityType: "ZatcaTaxProfile",
        entityId: profile.id,
        action: "APPROVE",
        after: { supplierKey, vatStatus: profile.vatStatus, residency: profile.residency },
      },
    });
  });
  if (supplierKey !== PLATFORM_SUPPLIER_KEY) await redraftSellerOrders(supplierKey);
}

/**
 * Who supplies a seller's lines. A hold names the seller and says why nothing can
 * be issued yet; it never stops the payment.
 */
export function resolveSupplier(
  sellerId: string,
  profile: ZatcaTaxProfile | null,
): { supplierKey: string; thirdParty: boolean; holdReason: string | null } {
  const platform = { supplierKey: PLATFORM_SUPPLIER_KEY, thirdParty: false, holdReason: null };
  if (sellerId === PLATFORM_SUPPLIER_KEY) return platform;
  const hold = (holdReason: string) => ({ supplierKey: sellerId, thirdParty: false, holdReason });

  if (!profile) return hold("The seller has no tax profile");
  if (profile.residency === "UNKNOWN") return hold("The seller's residency is not confirmed");
  if (profile.residency === "NON_RESIDENT") return hold("A non-resident seller cannot be invoiced automatically");
  if (profile.vatStatus === "UNKNOWN") return hold("The seller's VAT registration is not confirmed");
  if (profile.vatStatus === "REGISTERED") {
    return { supplierKey: sellerId, thirdParty: Boolean(profile.thirdPartyAcceptedAt), holdReason: null };
  }
  if (!profile.verifiedAt) return hold("The seller's VAT status is awaiting admin verification");
  return platform;
}
