/**
 * The PKCS#10 request sent to ZATCA for a unit's certificate. Built here because
 * the key is never available as a file, only as something that signs.
 */
import { createPublicKey, verify } from "node:crypto";
import {
  derBitString,
  derOctetString,
  derOid,
  derPrintableString,
  derSequence,
  derSet,
  derTlv,
  derUtf8String,
} from "./der";

export type ZatcaEnvironmentName = "SANDBOX" | "SIMULATION" | "PRODUCTION";
export type CsrInput = {
  commonName: string;
  organizationName: string;
  /** The branch name; for a VAT group member, its 10-digit TIN. */
  organizationUnit: string;
  vatNumber: string;
  serialNumber: { solution: string; version: string; uuid: string };
  address: string;
  industry: string;
  environment: ZatcaEnvironmentName;
};

const TEMPLATE_NAMES: Record<ZatcaEnvironmentName, string> = {
  SANDBOX: "TSTZATCA-Code-Signing",
  SIMULATION: "PREZATCA-Code-Signing",
  PRODUCTION: "ZATCA-Code-Signing",
};
/** Standard and simplified invoices; the last two positions are reserved. */
const INVOICE_TYPES = "1100";

const OID = {
  countryName: "2.5.4.6",
  organizationalUnitName: "2.5.4.11",
  organizationName: "2.5.4.10",
  commonName: "2.5.4.3",
  /** ZATCA's "SN" is surname, not serialNumber (2.5.4.5). */
  surname: "2.5.4.4",
  userId: "0.9.2342.19200300.100.1.1",
  title: "2.5.4.12",
  registeredAddress: "2.5.4.26",
  businessCategory: "2.5.4.15",
  extensionRequest: "1.2.840.113549.1.9.14",
  certificateTemplateName: "1.3.6.1.4.1.311.20.2",
  subjectAltName: "2.5.29.17",
  ecdsaWithSha256: "1.2.840.10045.4.3.2",
};

/** Missing or unusable values fail here, before anything is sent to ZATCA. */
function check(input: CsrInput): void {
  const texts = {
    commonName: input.commonName,
    organizationName: input.organizationName,
    organizationUnit: input.organizationUnit,
    address: input.address,
    industry: input.industry,
    solution: input.serialNumber?.solution,
    version: input.serialNumber?.version,
    uuid: input.serialNumber?.uuid,
  };
  for (const [name, value] of Object.entries(texts)) {
    if (!value?.trim() || /\p{Cc}/u.test(value)) throw new Error(`CSR ${name} is missing or has control characters`);
  }
  // X.520 bounds these names; ZATCA's CA refuses longer ones.
  for (const name of ["commonName", "organizationName", "organizationUnit"] as const) {
    if ([...input[name]].length > 64) throw new Error(`CSR ${name} is longer than 64 characters`);
  }
  for (const name of ["solution", "version", "uuid"] as const) {
    if (texts[name]!.includes("|")) throw new Error(`CSR serial number ${name} cannot contain "|"`);
  }
  if (!/^3\d{13}3$/.test(input.vatNumber ?? "")) {
    throw new Error("CSR VAT number must be 15 digits, starting and ending with 3");
  }
  // The 11th digit marks a VAT group, whose members are told apart by TIN.
  if (input.vatNumber[10] === "1" && !/^\d{10}$/.test(input.organizationUnit)) {
    throw new Error("CSR organizationUnit of a VAT group member must be its 10-digit TIN");
  }
  if (!Object.hasOwn(TEMPLATE_NAMES, input.environment)) throw new Error("CSR environment is unknown");
}

/** A distinguished name: one attribute to each part, in the order given. */
const name = (...attributes: [oid: string, value: Buffer][]): Buffer =>
  derSequence(...attributes.map(([oid, value]) => derSet(derSequence(derOid(oid), value))));

const extension = (oid: string, value: Buffer): Buffer => derSequence(derOid(oid), derOctetString(value));

function requestInfo(input: CsrInput, publicKeySpki: Buffer): Buffer {
  const subject = name(
    [OID.countryName, derPrintableString("SA")],
    [OID.organizationalUnitName, derUtf8String(input.organizationUnit)],
    [OID.organizationName, derUtf8String(input.organizationName)],
    [OID.commonName, derUtf8String(input.commonName)],
  );
  const { solution, version, uuid } = input.serialNumber;
  const unit = name(
    [OID.surname, derUtf8String(`1-${solution}|2-${version}|3-${uuid}`)],
    [OID.userId, derUtf8String(input.vatNumber)],
    [OID.title, derUtf8String(INVOICE_TYPES)],
    [OID.registeredAddress, derUtf8String(input.address)],
    [OID.businessCategory, derUtf8String(input.industry)],
  );
  const extensions = derSequence(
    extension(OID.certificateTemplateName, derPrintableString(TEMPLATE_NAMES[input.environment])),
    // GeneralNames holding one directoryName, which is tagged [4] explicitly.
    extension(OID.subjectAltName, derSequence(derTlv(0xa4, unit))),
  );
  const attributes = derTlv(0xa0, derSequence(derOid(OID.extensionRequest), derSet(extensions)));
  const versionOne = derTlv(0x02, Buffer.from([0]));
  return derSequence(versionOne, subject, publicKeySpki, attributes);
}

export function buildCsrPem(
  input: CsrInput,
  key: { publicKeySpki: Buffer; signSha256(data: Buffer): Buffer },
): string {
  check(input);
  const publicKey = createPublicKey({ key: key.publicKeySpki, format: "der", type: "spki" });
  if (publicKey.asymmetricKeyDetails?.namedCurve !== "secp256k1") throw new Error("CSR key must be on secp256k1");
  const info = requestInfo(input, key.publicKeySpki);
  const signature = key.signSha256(info);
  if (!verify("sha256", info, { key: publicKey, dsaEncoding: "der" }, signature)) {
    throw new Error("The CSR signature does not match the public key");
  }
  const der = derSequence(info, derSequence(derOid(OID.ecdsaWithSha256)), derBitString(signature));
  const lines = der.toString("base64").match(/.{1,64}/g)!;
  return `-----BEGIN CERTIFICATE REQUEST-----\n${lines.join("\n")}\n-----END CERTIFICATE REQUEST-----\n`;
}
