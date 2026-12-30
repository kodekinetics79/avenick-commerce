import { execFileSync, spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCsrPem, type CsrInput, type ZatcaEnvironmentName } from "../zatca/csr";

// All names and numbers below are invented test data.
const input: CsrInput = {
  commonName: "EXAMPLE-EGS-399999999900003",
  organizationName: "Example Trading Company",
  organizationUnit: "Riyadh Branch",
  vatNumber: "399999999900003",
  serialNumber: { solution: "ExampleSolution", version: "1.0", uuid: "0f8fad5b-d9cb-469f-a165-70867728950e" },
  address: "RRRD2929",
  industry: "Supply activities",
  environment: "SANDBOX",
};

const TEMPLATES: Record<ZatcaEnvironmentName, string> = {
  SANDBOX: "TSTZATCA-Code-Signing",
  SIMULATION: "PREZATCA-Code-Signing",
  PRODUCTION: "ZATCA-Code-Signing",
};
const ENVIRONMENTS = Object.keys(TEMPLATES) as ZatcaEnvironmentName[];

let directory: string;
let keyPath: string;
let privateKey: KeyObject;
let publicKeySpki: Buffer;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "zatca-csr-"));
  keyPath = join(directory, "unit.key");
  execFileSync("openssl", ["ecparam", "-name", "secp256k1", "-genkey", "-noout", "-out", keyPath], { stdio: "pipe" });
  privateKey = createPrivateKey(readFileSync(keyPath, "utf8"));
  publicKeySpki = createPublicKey(privateKey).export({ type: "spki", format: "der" });
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const signer = () => ({
  publicKeySpki,
  signSha256: (data: Buffer) => sign("sha256", data, { key: privateKey, dsaEncoding: "der" }),
});

/** openssl's answer about a CSR: stdout and stderr together. */
function openssl(args: string[], csr: string): string {
  const path = join(directory, "request.csr");
  writeFileSync(path, csr);
  const result = spawnSync("openssl", [...args, "-in", path], { encoding: "utf8" });
  expect(result.status).toBe(0);
  return result.stdout + result.stderr;
}

const derOf = (pem: string): Buffer => Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ""), "base64");

/** The signed part of a CSR: the first element inside the outer sequence. */
function requestInfo(pem: string): Buffer {
  const der = derOf(pem);
  const header = (at: number) => {
    const first = der[at + 1]!;
    if (first < 128) return { start: at + 2, length: first };
    const count = first & 0x7f;
    return { start: at + 2 + count, length: der.readUIntBE(at + 2, count) };
  };
  const outer = header(0);
  const inner = header(outer.start);
  return der.subarray(outer.start, inner.start + inner.length);
}

/** The request openssl itself makes from the reference configuration of spec 2.4. */
function referenceCsr(environment: ZatcaEnvironmentName, organizationName: string): string {
  const config = join(directory, "csr.cnf");
  const output = join(directory, "reference.csr");
  writeFileSync(
    config,
    `oid_section = OIDs
[OIDs]
certificateTemplateName = 1.3.6.1.4.1.311.20.2
[req]
default_md = sha256
prompt = no
utf8 = yes
string_mask = utf8only
distinguished_name = dn
req_extensions = v3_req
[dn]
C = SA
OU = Riyadh Branch
O = ${organizationName}
CN = EXAMPLE-EGS-399999999900003
[v3_req]
certificateTemplateName = ASN1:PRINTABLESTRING:${TEMPLATES[environment]}
subjectAltName = dirName:alt_names
[alt_names]
SN = 1-ExampleSolution|2-1.0|3-0f8fad5b-d9cb-469f-a165-70867728950e
UID = 399999999900003
title = 1100
registeredAddress = RRRD2929
businessCategory = Supply activities
`,
  );
  execFileSync("openssl", ["req", "-new", "-sha256", "-key", keyPath, "-config", config, "-out", output], {
    stdio: "pipe",
  });
  return readFileSync(output, "utf8");
}

describe("buildCsrPem", () => {
  it("passes openssl's own verification", () => {
    const csr = buildCsrPem(input, signer());
    expect(openssl(["req", "-noout", "-verify"], csr)).toMatch(/verify OK/i);
    expect(csr).toMatch(
      /^-----BEGIN CERTIFICATE REQUEST-----\n([A-Za-z0-9+/=]{64}\n)*[A-Za-z0-9+/=]{1,64}\n-----END CERTIFICATE REQUEST-----\n$/,
    );
  });

  it("states the subject in the order C, OU, O, CN and the five SAN attributes", () => {
    const text = openssl(["req", "-noout", "-text"], buildCsrPem(input, signer()));
    expect(text).toMatch(
      /Subject: C ?= ?SA, OU ?= ?Riyadh Branch, O ?= ?Example Trading Company, CN ?= ?EXAMPLE-EGS-399999999900003/,
    );
    expect(text).toContain("secp256k1");
    expect(text).toContain("ecdsa-with-SHA256");
    expect(text).toMatch(
      /DirName:\/?SN ?= ?1-ExampleSolution\|2-1\.0\|3-0f8fad5b-d9cb-469f-a165-70867728950e.*UID ?= ?399999999900003.*title ?= ?1100.*registeredAddress ?= ?RRRD2929.*businessCategory ?= ?Supply activities/,
    );
  });

  it.each(ENVIRONMENTS)("carries the certificate template name for %s", (environment) => {
    const csr = buildCsrPem({ ...input, environment }, signer());
    expect(openssl(["req", "-noout", "-text"], csr)).toContain("1.3.6.1.4.1.311.20.2");
    // An extension value: OCTET STRING holding one PrintableString, not critical.
    const name = Buffer.from(TEMPLATES[environment]);
    const extension = Buffer.concat([Buffer.from([0x04, name.length + 2, 0x13, name.length]), name]);
    expect(derOf(csr).includes(extension)).toBe(true);
  });

  it.each(ENVIRONMENTS)("is byte for byte what openssl builds from the reference config (%s)", (environment) => {
    const ours = buildCsrPem({ ...input, environment }, signer());
    expect(requestInfo(ours).toString("hex")).toBe(
      requestInfo(referenceCsr(environment, "Example Trading Company")).toString("hex"),
    );
  });

  it("writes an Arabic legal name as UTF8String, as openssl does", () => {
    const organizationName = "شركة المثال للتجارة";
    const ours = buildCsrPem({ ...input, organizationName }, signer());
    expect(requestInfo(ours).toString("hex")).toBe(
      requestInfo(referenceCsr("SANDBOX", organizationName)).toString("hex"),
    );
    expect(openssl(["req", "-noout", "-verify"], ours)).toMatch(/verify OK/i);
  });

  it.each([
    ["a VAT number that is not 15 digits from 3 to 3", { vatNumber: "123" }, /VAT number/],
    ["a VAT group member without its 10-digit TIN", { vatNumber: "399999999910003" }, /10-digit TIN/],
    ["an empty name", { organizationName: "  " }, /organizationName/],
    ["a missing industry", { industry: undefined as unknown as string }, /industry/],
    ["a line break", { address: "RRRD\n2929" }, /address/],
    ["a separator in the serial number", { serialNumber: { ...input.serialNumber, solution: "a|b" } }, /solution/],
    ["an unknown environment", { environment: "TEST" as ZatcaEnvironmentName }, /environment/],
  ])("refuses %s", (_, change, message) => {
    expect(() => buildCsrPem({ ...input, ...change }, signer())).toThrow(message);
  });

  it.each(["commonName", "organizationName", "organizationUnit"] as const)(
    "takes 64 characters of %s and refuses 65",
    (field) => {
      const csr = buildCsrPem({ ...input, [field]: "ش".repeat(64) }, signer());
      expect(openssl(["req", "-noout", "-verify"], csr)).toMatch(/verify OK/i);
      expect(() => buildCsrPem({ ...input, [field]: "A".repeat(65) }, signer())).toThrow(
        new RegExp(`${field} is longer than 64 characters`),
      );
    },
  );

  it("refuses a key on another curve, before signing with it", () => {
    const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    let used = false;
    expect(() =>
      buildCsrPem(input, {
        publicKeySpki: other.publicKey.export({ type: "spki", format: "der" }),
        signSha256: (data) => {
          used = true;
          return sign("sha256", data, { key: other.privateKey, dsaEncoding: "der" });
        },
      }),
    ).toThrow(/secp256k1/);
    expect(used).toBe(false);
  });

  it("accepts a VAT group member named by TIN", () => {
    const csr = buildCsrPem({ ...input, vatNumber: "399999999910003", organizationUnit: "3999999999" }, signer());
    expect(openssl(["req", "-noout", "-verify"], csr)).toMatch(/verify OK/i);
  });

  it("refuses a signature that does not match the public key", () => {
    const other = join(directory, "other.key");
    execFileSync("openssl", ["ecparam", "-name", "secp256k1", "-genkey", "-noout", "-out", other], { stdio: "pipe" });
    const key = createPrivateKey(readFileSync(other, "utf8"));
    expect(() =>
      buildCsrPem(input, {
        publicKeySpki,
        signSha256: (data) => sign("sha256", data, { key, dsaEncoding: "der" }),
      }),
    ).toThrow(/does not match/);
  });
});
