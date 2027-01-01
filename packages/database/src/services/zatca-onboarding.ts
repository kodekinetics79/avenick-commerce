/**
 * Connects a supplier's signing unit to ZATCA: key and certificate request,
 * compliance CSID (with the OTP), the six compliance documents, production CSID.
 * Each step is saved, so a stopped run is finished without another OTP.
 *
 * The OTP is used in the one request that needs it and is never stored, logged
 * or put in an error. Keys, tokens and secrets are stored encrypted and never
 * returned. A unit's counter and last hash are never written here.
 *
 * Callers authorise: only the supplier's own user (or an admin for the platform)
 * may connect, replace or disconnect a unit.
 */
import { randomUUID } from "node:crypto";
import { Prisma, type ZatcaTaxProfile, type ZatcaUnit, type ZatcaUnitStatus } from "@prisma/client";
import { isEncryptionConfigured } from "@avenick/utils/crypto";
import { platformName } from "@avenick/utils/portal-config";
import { db } from "../client";
import { ZatcaClient, type ZatcaCredential, type ZatcaMessage, type ZatcaVerdict } from "../zatca/api";
import { parseCertificate } from "../zatca/cert";
import { buildCsrPem, type ZatcaEnvironmentName } from "../zatca/csr";
import { createSealedKey, openCredential, openSigner, sealCredential, type KeyContext } from "../zatca/keys";
import { FIRST_PREVIOUS_HASH, riyadhDateTime, type ZatcaDocumentModel, type ZatcaParty } from "../zatca/model";
import { signInvoice } from "../zatca/sign";
import { sellerParty } from "./zatca-issuance";
import { requireCurrentAdminActor, requireCurrentSellerActor } from "./checkout-invariants";
import { NO_PENDING, promoteRenewal, sendUnsent, unsentOf } from "./zatca-submission";
import { PLATFORM_SUPPLIER_KEY, ZatcaError, getTaxProfile, issuerKey, profileIssues, type Issue } from "./zatca-profile";

export type OnboardingState = {
  status: "NOT_STARTED" | "PROFILE_COMPLETE" | ZatcaUnitStatus | "RENEWAL_DUE";
  profileIssues: Issue[];
  unit: {
    environment: ZatcaEnvironmentName;
    serial: string;
    certificateExpiresAt: Date | null;
    lastError: string | null;
    activatedAt: Date | null;
  } | null;
  /** The errors of the compliance document that stopped the last run. */
  checks: ZatcaMessage[];
  /**
   * A replacement of an active unit that is not in force yet: the unit goes on signing and
   * sending as before. `unsent` documents must go before the new certificate can take over.
   */
  renewal: { status: ZatcaUnitStatus | "CERTIFICATE_ISSUED"; unsent: number } | null;
};

type Deps = { fetcher?: typeof fetch };
type UnitRef = { supplierKey: string; environment: ZatcaEnvironmentName; actorId: string };
type Tx = Prisma.TransactionClient;

const RENEWAL_NOTICE_MS = 30 * 86_400_000;
const CHANGED = "The unit changed while it was being connected; start again";
const NEW_OTP = "A new one-time code is needed to connect this unit";

/**
 * A signing unit is a legal signing credential. The portal checks the session,
 * but this service also proves the owner or platform admin still holds that
 * authority inside the transaction that writes the unit.
 */
async function requireUnitActor(tx: Tx, supplierKey: string, actorId: string) {
  if (supplierKey === PLATFORM_SUPPLIER_KEY) {
    await requireCurrentAdminActor(tx, actorId);
    return;
  }
  await requireCurrentSellerActor(tx, actorId, supplierKey, "settings.manage");
  const owner = await tx.sellerProfile.findFirst({
    where: { id: supplierKey, userId: actorId, deletedAt: null },
    select: { id: true },
  });
  if (!owner) throw new Error("Current seller owner authority is required");
}

const findUnit = (supplierKey: string, environment: ZatcaEnvironmentName) =>
  db.zatcaUnit.findUnique({ where: { supplierKey_environment: { supplierKey, environment } } });

/** What stops this profile from getting a certificate. */
function onboardingIssues(profile: ZatcaTaxProfile | null): Issue[] {
  const issues = profileIssues(profile);
  if (profile?.vatStatus === "NOT_REGISTERED") {
    issues.push({ field: "vatStatus", message: "Only a VAT registered supplier can connect a signing unit" });
  }
  // The 11th digit of a VAT number is 1 for a group; its certificate names the member.
  if (profile?.vatStatus === "REGISTERED" && profile.vatNumber?.[10] === "1" && !/^\d{10}$/.test(profile.branchName.trim())) {
    issues.push({ field: "branchName", message: "For a VAT group member, enter the member's 10-digit TIN as the branch name" });
  }
  return issues;
}

async function readyProfile(supplierKey: string): Promise<ZatcaTaxProfile> {
  const profile = await getTaxProfile(supplierKey);
  const issues = onboardingIssues(profile);
  if (issues.length) throw new ZatcaError("NOT_READY", "Complete the tax profile before connecting a unit", issues);
  return profile!;
}

export async function getOnboardingState(
  supplierKey: string,
  environment: ZatcaEnvironmentName,
): Promise<OnboardingState> {
  const key = issuerKey(supplierKey);
  const [profile, unit] = await Promise.all([getTaxProfile(key), findUnit(key, environment)]);
  const issues = onboardingIssues(profile);
  if (!unit) {
    const status = issues.length ? "NOT_STARTED" : "PROFILE_COMPLETE";
    return { status, profileIssues: issues, unit: null, checks: [], renewal: null };
  }
  const expiring =
    unit.status === "ACTIVE" &&
    !!unit.certificateExpiresAt &&
    unit.certificateExpiresAt.getTime() - Date.now() <= RENEWAL_NOTICE_MS;
  const last = await db.auditLog.findFirst({
    where: { entityType: "ZatcaUnit", entityId: unit.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { after: true },
  });
  return {
    status: expiring ? "RENEWAL_DUE" : unit.status,
    profileIssues: issues,
    unit: {
      environment: unit.environment,
      serial: unit.serial,
      certificateExpiresAt: unit.certificateExpiresAt,
      lastError: unit.lastError,
      activatedAt: unit.activatedAt,
    },
    checks: (last?.after as { checks?: ZatcaMessage[] } | null)?.checks ?? [],
    renewal: unit.pendingSealedKey
      ? {
          status: unit.pendingCertificate ? "CERTIFICATE_ISSUED" : unit.pendingStatus!,
          unsent: await unsentOf(unit.id),
        }
      : null,
  };
}

/** Text a certificate request can carry: one line, at most `max` characters. */
const csrText = (value: string, max = 64) =>
  [...value.replace(/[\u0000-\u001f\u007f|]/g, " ").trim()].slice(0, max).join("").trim();

function certificateRequest(
  supplierKey: string,
  environment: ZatcaEnvironmentName,
  profile: ZatcaTaxProfile,
  key: ReturnType<typeof createSealedKey>,
) {
  const serialNumber = { solution: csrText(platformName()), version: "1.0", uuid: randomUUID() };
  const commonName = csrText(`EGS-${environment}-${supplierKey}`);
  const csr = buildCsrPem(
    {
      commonName,
      organizationName: csrText(profile.legalNameEn),
      organizationUnit: csrText(profile.branchName),
      vatNumber: profile.vatNumber!,
      serialNumber,
      address: csrText(
        `${profile.buildingNumber} ${profile.streetEn}, ${profile.districtEn}, ${profile.cityEn} ${profile.postalZone}`,
        200,
      ),
      industry: csrText(profile.businessCategory, 127),
      environment,
    },
    { publicKeySpki: key.publicKeySpki, signSha256: openSigner(key.sealed, { supplierKey, environment }).signSha256 },
  );
  const serial = `1-${serialNumber.solution}|2-${serialNumber.version}|3-${serialNumber.uuid}`;
  return { csr, serial, commonName };
}

async function auditUnit(
  tx: Tx,
  unit: ZatcaUnit,
  actorId: string,
  action: "CREATE" | "UPDATE" | "ACTIVATE" | "SUSPEND",
  after: Prisma.InputJsonObject,
) {
  await tx.auditLog.create({
    data: {
      actorId,
      sellerId: unit.sellerId,
      entityType: "ZatcaUnit",
      entityId: unit.id,
      action,
      after: { environment: unit.environment, ...after },
    },
  });
}

/** Moves the unit on, only while it is still where this run left it. */
async function transition(
  unit: ZatcaUnit,
  data: Prisma.ZatcaUnitUpdateManyMutationInput & { status: ZatcaUnitStatus },
  actorId: string,
  action: "UPDATE" | "ACTIVATE" = "UPDATE",
): Promise<ZatcaUnit> {
  return db.$transaction(async (tx) => {
    await requireUnitActor(tx, unit.supplierKey, actorId);
    const { count } = await tx.zatcaUnit.updateMany({
      where: { id: unit.id, status: unit.status, sealedKey: unit.sealedKey },
      data,
    });
    if (!count) throw new ZatcaError("CONFLICT", CHANGED);
    await auditUnit(tx, unit, actorId, action, { from: unit.status, status: data.status });
    return tx.zatcaUnit.findUniqueOrThrow({ where: { id: unit.id } });
  });
}

/** Saves why a run stopped; the unit stays at its step. */
async function recordFailure(unit: ZatcaUnit, actorId: string, lastError: string, checks: ZatcaMessage[] = []) {
  await db.$transaction(async (tx) => {
    await requireUnitActor(tx, unit.supplierKey, actorId);
    const { count } = await tx.zatcaUnit.updateMany({
      where: { id: unit.id, sealedKey: unit.sealedKey, pendingSealedKey: unit.pendingSealedKey },
      data: { lastError },
    });
    if (count) await auditUnit(tx, unit, actorId, "UPDATE", { status: unit.status, lastError, checks });
  });
}

/** The authority's codes, for the supplier to read. */
function failureText(what: string, verdict: ZatcaVerdict) {
  const why = {
    auth: "the tax authority refused the credentials",
    retry: "the tax authority could not be reached; try again",
    use_reporting: "the tax authority did not accept it",
    mismatch: "the answer could not be read",
    rejected: "the tax authority refused it",
    accepted: "the answer could not be read",
  }[verdict.outcome];
  const codes = verdict.errors.map((error) => [error.code, error.message].filter(Boolean).join(" ")).join("; ");
  return `${what}: ${why}${codes ? ` (${codes})` : ""}`.slice(0, 1000);
}

const nothingUnsent = async (tx: Tx, unitId: string) => {
  const unsent = await unsentOf(unitId, tx);
  if (unsent) throw new ZatcaError("CONFLICT", `Send the ${unsent} waiting document(s) of this unit first`);
};

export async function startOnboarding(
  input: UnitRef & {
    otp: string;
    /** Confirms that an active unit is to be replaced (renewal). */
    replaceActive?: boolean;
  },
  deps: Deps = {},
): Promise<OnboardingState> {
  const supplierKey = issuerKey(input.supplierKey);
  const { environment, actorId } = input;
  const otp = input.otp.trim();
  if (!/^\d{6}$/.test(otp)) {
    throw new ZatcaError("INVALID", "The one-time code is 6 digits", [{ field: "otp", message: "6 digits" }]);
  }
  const profile = await readyProfile(supplierKey);
  if (!isEncryptionConfigured()) throw new ZatcaError("NOT_READY", "Encryption is not configured on the server");
  const existing = await findUnit(supplierKey, environment);
  if (existing?.status === "ACTIVE" && !input.replaceActive) {
    throw new ZatcaError("CONFLICT", "This unit is active; confirm that it should be replaced");
  }
  const vatChanged = !!existing && existing.vatNumber !== profile.vatNumber;
  // An active unit stays in force while its replacement is collected beside it. Not so after a
  // change of VAT number: the old key must not sign for the new registration.
  const renewing = existing?.status === "ACTIVE" && !vatChanged;
  // Checked before the OTP is spent, and again when the new CSID is saved.
  if (vatChanged) await nothingUnsent(db, existing.id);

  // Authority is proved before spending the OTP or calling the tax authority.
  // Persistence checks it again below because the actor may be revoked while
  // the external request is in flight.
  await db.$transaction((tx) => requireUnitActor(tx, supplierKey, actorId));
  const client = new ZatcaClient(environment, deps.fetcher);
  const key = createSealedKey({ supplierKey, environment });
  const { csr, serial, commonName } = certificateRequest(supplierKey, environment, profile, key);
  const identity = { serial, commonName, vatNumber: profile.vatNumber!, sealedKey: key.sealed, csr };
  const owner = { supplierKey, sellerId: supplierKey === PLATFORM_SUPPLIER_KEY ? null : supplierKey, environment };

  const result = await client.requestComplianceCsid({ csr, otp });
  if (!result.ok) {
    // A unit that works is left as it is; a new one is kept to show why it failed.
    const unit =
      existing ??
      (await db.$transaction(async (tx) => {
        await requireUnitActor(tx, supplierKey, actorId);
        const made = await tx.zatcaUnit.create({ data: { ...owner, ...identity } });
        await auditUnit(tx, made, actorId, "CREATE", { status: made.status });
        return made;
      }));
    await recordFailure(unit, actorId, failureText("The one-time code was not accepted", result.verdict));
    return getOnboardingState(supplierKey, environment);
  }

  const compliance = sealedCsid({ supplierKey, environment }, result.csid);
  if (renewing) {
    const unit = await savePending(
      existing,
      {
        ...NO_PENDING,
        pendingStatus: "COMPLIANCE_ISSUED",
        pendingSealedKey: key.sealed,
        pendingCsr: csr,
        pendingSerial: serial,
        pendingCommonName: commonName,
        pendingComplianceToken: compliance.token,
        pendingComplianceSecret: compliance.secret,
        pendingComplianceRequestId: result.csid.requestId,
        lastError: null,
      },
      actorId,
      "COMPLIANCE_ISSUED",
    );
    await finishRenewal(client, unit, profile, actorId, deps);
    return getOnboardingState(supplierKey, environment);
  }

  const data = {
    ...NO_PENDING,
    ...identity,
    status: "COMPLIANCE_ISSUED" as const,
    complianceToken: compliance.token,
    complianceSecret: compliance.secret,
    complianceRequestId: result.csid.requestId,
    certificate: null,
    token: null,
    secret: null,
    certificateExpiresAt: null,
    lastError: null,
    // A new VAT registration is a new activation.
    ...(vatChanged ? { activatedAt: null } : {}),
  };
  const unit = await db.$transaction(async (tx) => {
    await requireUnitActor(tx, supplierKey, actorId);
    if (!existing) {
      const made = await tx.zatcaUnit.create({ data: { ...owner, ...data } });
      await auditUnit(tx, made, actorId, "CREATE", { status: made.status });
      return made;
    }
    // Holds off issuing while this looks at what is unsent.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "ZatcaUnit" WHERE id = ${existing.id} FOR UPDATE`);
    if (vatChanged) await nothingUnsent(tx, existing.id);
    const { count } = await tx.zatcaUnit.updateMany({
      where: { id: existing.id, status: existing.status, sealedKey: existing.sealedKey },
      data,
    });
    if (!count) throw new ZatcaError("CONFLICT", CHANGED);
    await auditUnit(tx, existing, actorId, "UPDATE", { from: existing.status, status: data.status });
    return tx.zatcaUnit.findUniqueOrThrow({ where: { id: existing.id } });
  });

  await finish(client, unit, profile, actorId);
  return getOnboardingState(supplierKey, environment);
}

/** Continues a stopped run, or a waiting replacement, from the step it reached, with no new OTP. */
export async function resumeOnboarding(input: UnitRef, deps: Deps = {}): Promise<OnboardingState> {
  const supplierKey = issuerKey(input.supplierKey);
  const { environment, actorId } = input;
  let unit = await findUnit(supplierKey, environment);
  if (!unit) throw new ZatcaError("NOT_FOUND", "There is no signing unit to resume");
  if (unit.status === "KEY_CREATED" || unit.status === "REVOKED") throw new ZatcaError("NOT_READY", NEW_OTP);

  if (unit.status === "SUSPENDED") {
    // Tries the same credentials again, so that what is queued can be sent.
    const credential = environment === "SANDBOX" ? unit.complianceToken : unit.token;
    if (!unit.certificate || !credential || !(unit.certificateExpiresAt && unit.certificateExpiresAt > new Date())) {
      throw new ZatcaError("NOT_READY", NEW_OTP);
    }
    // After a change of VAT number the unit comes back only to send what it has already signed.
    const profile = await getTaxProfile(supplierKey);
    const lastError = profile && unit.vatNumber !== profile.vatNumber ? `The VAT number changed. ${NEW_OTP}` : null;
    if (lastError && !(await unsentOf(unit.id))) throw new ZatcaError("NOT_READY", lastError);
    unit = await transition(unit, { status: "ACTIVE", lastError }, actorId, "ACTIVATE");
    if (lastError) return getOnboardingState(supplierKey, environment);
  }
  if (unit.status !== "ACTIVE" || unit.pendingSealedKey) {
    const profile = await readyProfile(supplierKey);
    if (unit.vatNumber !== profile.vatNumber) throw new ZatcaError("NOT_READY", `The VAT number changed. ${NEW_OTP}`);
    const run = unit.status === "ACTIVE" ? finishRenewal : finish;
    await run(new ZatcaClient(environment, deps.fetcher), unit, profile, actorId, deps);
  }
  return getOnboardingState(supplierKey, environment);
}

/** Stops the unit signing and sending, and destroys its key and credentials. */
export async function disconnectUnit(input: UnitRef): Promise<void> {
  const supplierKey = issuerKey(input.supplierKey);
  const { environment, actorId } = input;
  await db.$transaction(async (tx) => {
    await requireUnitActor(tx, supplierKey, actorId);
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ZatcaUnit" WHERE "supplierKey" = ${supplierKey} AND environment::text = ${environment} FOR UPDATE`,
    );
    const unit = await tx.zatcaUnit.findUnique({ where: { supplierKey_environment: { supplierKey, environment } } });
    if (!unit) throw new ZatcaError("NOT_FOUND", "There is no signing unit to disconnect");
    if (unit.status === "REVOKED") return;
    await nothingUnsent(tx, unit.id);
    await tx.zatcaUnit.update({
      where: { id: unit.id },
      data: {
        ...NO_PENDING,
        status: "REVOKED",
        // The column is required: an empty value opens nothing.
        sealedKey: "",
        certificate: null,
        certificateExpiresAt: null,
        complianceToken: null,
        complianceSecret: null,
        complianceRequestId: null,
        token: null,
        secret: null,
        lastError: null,
        activatedAt: null,
      },
    });
    await auditUnit(tx, unit, actorId, "SUSPEND", { from: unit.status, status: "REVOKED" });
  });
}

const sealedTo = ({ supplierKey, environment }: ZatcaUnit): KeyContext => ({ supplierKey, environment });

/** A CSID's token and secret, sealed so that they open only for the unit they were given to. */
const sealedCsid = (to: KeyContext, { token, secret }: ZatcaCredential): ZatcaCredential => ({
  token: sealCredential(token, to, "token"),
  secret: sealCredential(secret, to, "secret"),
});

const complianceCredential = (unit: ZatcaUnit): ZatcaCredential => ({
  token: openCredential(unit.complianceToken!, sealedTo(unit), "token"),
  secret: openCredential(unit.complianceSecret!, sealedTo(unit), "secret"),
});

/** A CSID's certificate is its token, decoded. */
const certificateOf = ({ token }: ZatcaCredential) => Buffer.from(token, "base64").toString("utf8").replace(/\s/g, "");

/** From COMPLIANCE_ISSUED or COMPLIANCE_PASSED to ACTIVE, stopping at the first failure. */
async function finish(client: ZatcaClient, start: ZatcaUnit, profile: ZatcaTaxProfile, actorId: string) {
  let unit = start;
  if (unit.status === "COMPLIANCE_ISSUED") {
    const failure = await runChecks(client, unit, profile);
    if (failure) return recordFailure(unit, actorId, failure.message, failure.checks);
    unit = await transition(unit, { status: "COMPLIANCE_PASSED", lastError: null }, actorId);
  }
  const issued = await productionCertificate(client, unit);
  if ("failure" in issued) return recordFailure(unit, actorId, issued.failure);
  await transition(
    unit,
    {
      status: "ACTIVE",
      ...issued,
      // Kept unless a disconnect or a new VAT number cleared it: orders paid since are still ours to invoice.
      activatedAt: unit.activatedAt ?? new Date(),
      lastError: null,
    },
    actorId,
    "ACTIVATE",
  );
}

/** The replacement's own columns, under the names the steps read. */
const replacement = (unit: ZatcaUnit): ZatcaUnit => ({
  ...unit,
  sealedKey: unit.pendingSealedKey!,
  complianceToken: unit.pendingComplianceToken,
  complianceSecret: unit.pendingComplianceSecret,
  complianceRequestId: unit.pendingComplianceRequestId,
});

/**
 * The same steps for the replacement of an active unit, which keeps signing and sending
 * meanwhile. What the current certificate signed is sent before the new production CSID is
 * asked for, since that may put an end to the current one, and again before the swap.
 */
async function finishRenewal(
  client: ZatcaClient,
  start: ZatcaUnit,
  profile: ZatcaTaxProfile,
  actorId: string,
  deps: Deps,
) {
  let unit = start;
  if (unit.pendingStatus === "COMPLIANCE_ISSUED") {
    const failure = await runChecks(client, replacement(unit), profile);
    if (failure) return recordFailure(unit, actorId, failure.message, failure.checks);
    unit = await savePending(unit, { pendingStatus: "COMPLIANCE_PASSED", lastError: null }, actorId, "COMPLIANCE_PASSED");
  }
  await sendUnsent(unit.id, deps);
  if (!unit.pendingCertificate) {
    unit = await db.zatcaUnit.findUniqueOrThrow({ where: { id: unit.id } });
    if (unit.status !== "ACTIVE" || (await unsentOf(unit.id))) return waiting(unit, actorId);
    const issued = await productionCertificate(client, replacement(unit));
    if ("failure" in issued) return recordFailure(unit, actorId, issued.failure);
    unit = await savePending(
      unit,
      {
        pendingCertificate: issued.certificate,
        pendingToken: issued.token,
        pendingSecret: issued.secret,
        pendingCertificateExpiresAt: issued.certificateExpiresAt,
        lastError: null,
      },
      actorId,
      "CERTIFICATE_ISSUED",
    );
    // Something may have been signed while the certificate was on its way.
    await sendUnsent(unit.id, deps);
  }
  if (!(await promoteRenewal(unit.id, actorId))) {
    await waiting(await db.zatcaUnit.findUniqueOrThrow({ where: { id: unit.id } }), actorId);
  }
}

/** Says why the replacement is not in force yet. A suspended unit keeps the reason it was suspended. */
async function waiting(unit: ZatcaUnit, actorId: string) {
  const unsent = await unsentOf(unit.id);
  if (unit.status !== "ACTIVE" || !unsent) return;
  const why = `${unsent} document(s) signed with the current one have not been sent`;
  await recordFailure(unit, actorId, `The new certificate is waiting: ${why}. Send them, then resume`);
}

/** Saves a step of the replacement, only while the unit and it are still where this run left them. */
async function savePending(
  unit: ZatcaUnit,
  data: Prisma.ZatcaUnitUpdateManyMutationInput,
  actorId: string,
  renewal: string,
): Promise<ZatcaUnit> {
  return db.$transaction(async (tx) => {
    await requireUnitActor(tx, unit.supplierKey, actorId);
    const { count } = await tx.zatcaUnit.updateMany({
      where: { id: unit.id, status: "ACTIVE", sealedKey: unit.sealedKey, pendingSealedKey: unit.pendingSealedKey },
      data,
    });
    if (!count) throw new ZatcaError("CONFLICT", CHANGED);
    await auditUnit(tx, unit, actorId, "UPDATE", { status: "ACTIVE", renewal });
    return tx.zatcaUnit.findUniqueOrThrow({ where: { id: unit.id } });
  });
}

/** The certificate the unit will sign with and the credentials it sends with, checked against its key. */
async function productionCertificate(
  client: ZatcaClient,
  unit: ZatcaUnit,
): Promise<
  | { failure: string }
  | { certificate: string; token: string | null; secret: string | null; certificateExpiresAt: Date }
> {
  const compliance = complianceCredential(unit);
  let certificate = certificateOf(compliance);
  let production: ZatcaCredential | null = null;
  // The developer portal's production CSID is not this supplier's, so its unit keeps the compliance one.
  if (unit.environment !== "SANDBOX") {
    const result = await client.requestProductionCsid(compliance, unit.complianceRequestId!);
    if (!result.ok) return { failure: failureText("The production certificate was not issued", result.verdict) };
    certificate = result.csid.certificate;
    production = result.csid;
  }
  try {
    const parsed = parseCertificate(certificate);
    const signer = openSigner(unit.sealedKey, { supplierKey: unit.supplierKey, environment: unit.environment });
    if (!parsed.publicKeySpki.equals(signer.publicKeySpki)) throw new Error("It is for another key");
    const held = production && sealedCsid(sealedTo(unit), production);
    return {
      certificate,
      token: held?.token ?? null,
      secret: held?.secret ?? null,
      certificateExpiresAt: parsed.notAfter,
    };
  } catch {
    return { failure: "The certificate issued cannot be used with this unit's key" };
  }
}

const SAMPLE_BUYER: ZatcaParty = {
  name: "شركة اختبار الامتثال",
  vatNumber: "399999999900003",
  address: {
    street: "شارع الاختبار",
    buildingNumber: "1111",
    plotIdentification: "2222",
    district: "حي الاختبار",
    city: "الرياض",
    postalZone: "12345",
    region: "منطقة الرياض",
    countryCode: "SA",
  },
};
const KINDS = [
  ["388", "invoice"],
  ["381", "credit note"],
  ["383", "debit note"],
] as const;

/**
 * The six documents ZATCA wants before a production CSID: the supplier's real
 * details, an obviously made-up buyer and item, on a chain of their own.
 */
async function runChecks(
  client: ZatcaClient,
  unit: ZatcaUnit,
  profile: ZatcaTaxProfile,
): Promise<{ message: string; checks: ZatcaMessage[] } | null> {
  const compliance = complianceCredential(unit);
  const certificate = certificateOf(compliance);
  const signer = openSigner(unit.sealedKey, { supplierKey: unit.supplierKey, environment: unit.environment });
  const seller = sellerParty(profile);
  let previousHash = FIRST_PREVIOUS_HASH;
  let icv = 0;
  for (const profileName of ["STANDARD", "SIMPLIFIED"] as const) {
    let invoiceNumber = "";
    for (const [kind, noun] of KINDS) {
      const label = `${profileName === "STANDARD" ? "Standard" : "Simplified"} ${noun}`;
      const now = new Date();
      const { date, time } = riyadhDateTime(now);
      icv += 1;
      const number = `CMP-${icv}`;
      if (kind === "388") invoiceNumber = number;
      const model: ZatcaDocumentModel = {
        kind,
        profile: profileName,
        number,
        uuid: randomUUID(),
        issueDate: date,
        issueTime: time,
        icv,
        previousHash,
        seller,
        buyer: profileName === "STANDARD" ? SAMPLE_BUYER : { name: SAMPLE_BUYER.name },
        supplyDate: profileName === "STANDARD" ? date : undefined,
        paymentMeansCode: "10",
        reference: kind === "388" ? undefined : { number: invoiceNumber, issueDate: date, reason: "اختبار الامتثال" },
        lines: [{ name: "صنف اختبار الامتثال", quantity: 1, unitPrice: 10_000, discount: 0, vatRate: 15 }],
      };
      let signed: ReturnType<typeof signInvoice>;
      try {
        signed = signInvoice(model, { certificate, signSha256: signer.signSha256 }, now);
      } catch (error) {
        // The signing modules never put key material in an error.
        const cause = error instanceof Error ? error.message : "Unknown error";
        return { message: `${label} could not be signed: ${cause}`.slice(0, 1000), checks: [] };
      }
      const verdict = await client.checkCompliance(compliance, { invoiceHash: signed.hash, uuid: model.uuid, xml: signed.xml });
      if (verdict.outcome !== "accepted") {
        return {
          message: failureText(label, verdict),
          checks: verdict.errors.map(({ code, message }) => ({ code, message: `${label}: ${message}` })),
        };
      }
      previousHash = signed.hash;
    }
  }
  return null;
}
