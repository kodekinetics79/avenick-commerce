import { execFileSync, spawnSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseCertificate } from "../zatca/cert";
import { buildInvoiceXml } from "../zatca/invoice-xml";
import { FIRST_PREVIOUS_HASH, type ZatcaDocumentModel } from "../zatca/model";
import { decodeQr, encodeQr } from "../zatca/qr";
import { invoiceHash, qrFromXml, signInvoice, verifySignedXml, type SigningMaterial } from "../zatca/sign";

// All parties and numbers below are invented test data.
const seller: ZatcaDocumentModel["seller"] = {
  name: "Example Seller Trading Company",
  vatNumber: "399999999900003",
  id: { scheme: "CRN", value: "1010000000" },
  address: {
    street: "King Fahd Road",
    buildingNumber: "1234",
    plotIdentification: "5678",
    district: "Al Olaya",
    city: "Riyadh",
    postalZone: "12213",
    countryCode: "SA",
  },
};

function standard(overrides: Partial<ZatcaDocumentModel> = {}): ZatcaDocumentModel {
  return {
    kind: "388",
    profile: "STANDARD",
    number: "INV-000001",
    uuid: "8e6000cf-1a98-4174-b3e7-b5d5954bc10d",
    issueDate: "2026-12-01",
    issueTime: "13:45:00",
    icv: 1,
    previousHash: FIRST_PREVIOUS_HASH,
    seller,
    buyer: {
      name: "Example Buyer Company",
      vatNumber: "399999999800003",
      address: {
        street: "Prince Sultan Street",
        buildingNumber: "3456",
        plotIdentification: "7890",
        district: "Al Rawdah",
        city: "Jeddah",
        postalZone: "23435",
        region: "Makkah",
        countryCode: "SA",
      },
    },
    supplyDate: "2026-12-01",
    paymentMeansCode: "30",
    lines: [{ name: "Example product", quantity: 2, unitPrice: 10000, discount: 0, vatRate: 15 }],
    ...overrides,
  };
}

const simplified = (overrides: Partial<ZatcaDocumentModel> = {}) =>
  standard({ profile: "SIMPLIFIED", buyer: undefined, supplyDate: undefined, paymentMeansCode: "48", ...overrides });

const DS = "http://www.w3.org/2000/09/xmldsig#";

const base64Hex = (text: string): string =>
  Buffer.from(createHash("sha256").update(text, "utf8").digest("hex")).toString("base64");

// A throwaway key and self-signed certificate, made by openssl for this run only.
const SERIAL_HEX = "7A3F9C0011223344556677889900AABB";
let directory: string;
let privateKey: KeyObject;
let publicKeySpki: Buffer;
let certificate: string;
let material: SigningMaterial;
/** An hour into the certificate's validity, with milliseconds the signing time drops. */
let SIGNED_AT: Date;

const signWith = (key: KeyObject) => (data: Buffer) => sign("sha256", data, { key, dsaEncoding: "der" });

function throwaway(name: string): { key: KeyObject; certificate: string } {
  const keyPath = join(directory, `${name}.key`);
  const certificatePath = join(directory, `${name}.cer`);
  execFileSync("openssl", ["ecparam", "-name", "secp256k1", "-genkey", "-noout", "-out", keyPath], { stdio: "pipe" });
  execFileSync(
    "openssl",
    [
      ...["req", "-new", "-x509", "-sha256", "-key", keyPath, "-days", "2", "-set_serial", `0x${SERIAL_HEX}`],
      ...["-subj", "/DC=local/DC=example/CN=Test Issuing CA", "-outform", "DER", "-out", certificatePath],
    ],
    { stdio: "pipe" },
  );
  return {
    key: createPrivateKey(readFileSync(keyPath, "utf8")),
    certificate: readFileSync(certificatePath).toString("base64"),
  };
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "zatca-sign-"));
  const made = throwaway("unit");
  privateKey = made.key;
  certificate = made.certificate;
  publicKeySpki = createPublicKey(privateKey).export({ type: "spki", format: "der" });
  material = { certificate, signSha256: signWith(privateKey) };
  SIGNED_AT = new Date(parseCertificate(certificate).notBefore.getTime() + 3_600_123);
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const between = (text: string, open: string, close: string): string => {
  const start = text.indexOf(open);
  const end = text.indexOf(close, start + open.length);
  if (start < 0 || end < 0) throw new Error(`Not found: ${open}`);
  return text.slice(start + open.length, end);
};

/** What a verifier removes before hashing: the three blocks and the declaration. */
const stripped = (xml: string): string =>
  xml
    .replace('<?xml version="1.0" encoding="UTF-8"?>\n', "")
    .replace(/<ext:UBLExtensions>[\s\S]*<\/ext:UBLExtensions>/, "")
    .replace(/<cac:AdditionalDocumentReference><cbc:ID>QR<\/cbc:ID>[\s\S]*?<\/cac:AdditionalDocumentReference>/, "")
    .replace(/<cac:Signature>[\s\S]*?<\/cac:Signature>/, "");

/** Spec section 4.5, byte for byte, with the values named. */
const EXTENSIONS_TEMPLATE = `<ext:UBLExtensions>
    <ext:UBLExtension>
        <ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>
        <ext:ExtensionContent>
            <sig:UBLDocumentSignatures xmlns:sig="urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2" xmlns:sac="urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2" xmlns:sbc="urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2">
                <sac:SignatureInformation>
                    <cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>
                    <sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>
                    <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#" Id="signature">
                        <ds:SignedInfo>
                            <ds:CanonicalizationMethod Algorithm="http://www.w3.org/2006/12/xml-c14n11"/>
                            <ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"/>
                            <ds:Reference Id="invoiceSignedData" URI="">
                                <ds:Transforms>
                                    <ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">
                                        <ds:XPath>not(//ancestor-or-self::ext:UBLExtensions)</ds:XPath>
                                    </ds:Transform>
                                    <ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">
                                        <ds:XPath>not(//ancestor-or-self::cac:Signature)</ds:XPath>
                                    </ds:Transform>
                                    <ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">
                                        <ds:XPath>not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])</ds:XPath>
                                    </ds:Transform>
                                    <ds:Transform Algorithm="http://www.w3.org/2006/12/xml-c14n11"/>
                                </ds:Transforms>
                                <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
                                <ds:DigestValue>{INVOICE_HASH}</ds:DigestValue>
                            </ds:Reference>
                            <ds:Reference Type="http://www.w3.org/2000/09/xmldsig#SignatureProperties" URI="#xadesSignedProperties">
                                <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
                                <ds:DigestValue>{SIGNED_PROPERTIES_DIGEST}</ds:DigestValue>
                            </ds:Reference>
                        </ds:SignedInfo>
                        <ds:SignatureValue>{SIGNATURE}</ds:SignatureValue>
                        <ds:KeyInfo>
                            <ds:X509Data>
                                <ds:X509Certificate>{CERTIFICATE_BASE64}</ds:X509Certificate>
                            </ds:X509Data>
                        </ds:KeyInfo>
                        <ds:Object>
                            <xades:QualifyingProperties xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" Target="signature">
                                <xades:SignedProperties Id="xadesSignedProperties">
                                    <xades:SignedSignatureProperties>
                                        <xades:SigningTime>{SIGNING_TIME}</xades:SigningTime>
                                        <xades:SigningCertificate>
                                            <xades:Cert>
                                                <xades:CertDigest>
                                                    <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
                                                    <ds:DigestValue>{CERT_DIGEST}</ds:DigestValue>
                                                </xades:CertDigest>
                                                <xades:IssuerSerial>
                                                    <ds:X509IssuerName>{ISSUER}</ds:X509IssuerName>
                                                    <ds:X509SerialNumber>{SERIAL}</ds:X509SerialNumber>
                                                </xades:IssuerSerial>
                                            </xades:Cert>
                                        </xades:SigningCertificate>
                                    </xades:SignedSignatureProperties>
                                </xades:SignedProperties>
                            </xades:QualifyingProperties>
                        </ds:Object>
                    </ds:Signature>
                </sac:SignatureInformation>
            </sig:UBLDocumentSignatures>
        </ext:ExtensionContent>
    </ext:UBLExtension>
</ext:UBLExtensions>`;

/** Spec section 4.4: what is hashed, which is not what is embedded. */
const SIGNED_PROPERTIES_TEMPLATE = `<xades:SignedProperties xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" Id="xadesSignedProperties">
                                    <xades:SignedSignatureProperties>
                                        <xades:SigningTime>{SIGNING_TIME}</xades:SigningTime>
                                        <xades:SigningCertificate>
                                            <xades:Cert>
                                                <xades:CertDigest>
                                                    <ds:DigestMethod xmlns:ds="http://www.w3.org/2000/09/xmldsig#" Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
                                                    <ds:DigestValue xmlns:ds="http://www.w3.org/2000/09/xmldsig#">{CERT_DIGEST}</ds:DigestValue>
                                                </xades:CertDigest>
                                                <xades:IssuerSerial>
                                                    <ds:X509IssuerName xmlns:ds="http://www.w3.org/2000/09/xmldsig#">{ISSUER}</ds:X509IssuerName>
                                                    <ds:X509SerialNumber xmlns:ds="http://www.w3.org/2000/09/xmldsig#">{SERIAL}</ds:X509SerialNumber>
                                                </xades:IssuerSerial>
                                            </xades:Cert>
                                        </xades:SigningCertificate>
                                    </xades:SignedSignatureProperties>
                                </xades:SignedProperties>`;

const fill = (template: string, values: Record<string, string>): string =>
  template.replace(/\{([A-Z_0-9]+)\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`No value for ${name}`);
    return value;
  });

const values = (xml: string): Record<string, string> => {
  const digests = [...xml.matchAll(/<ds:DigestValue>([^<]*)<\/ds:DigestValue>/g)].map((m) => m[1]!);
  return {
    INVOICE_HASH: digests[0]!,
    SIGNED_PROPERTIES_DIGEST: digests[1]!,
    CERT_DIGEST: digests[2]!,
    SIGNATURE: between(xml, "<ds:SignatureValue>", "</ds:SignatureValue>"),
    CERTIFICATE_BASE64: between(xml, "<ds:X509Certificate>", "</ds:X509Certificate>"),
    SIGNING_TIME: between(xml, "<xades:SigningTime>", "</xades:SigningTime>"),
    ISSUER: between(xml, "<ds:X509IssuerName>", "</ds:X509IssuerName>"),
    SERIAL: between(xml, "<ds:X509SerialNumber>", "</ds:X509SerialNumber>"),
  };
};

describe("invoiceHash", () => {
  it("is the base64 of the raw SHA-256 of the UTF-8 bytes", () => {
    const text = "<a>شركة</a>";
    expect(invoiceHash(text)).toBe(createHash("sha256").update(Buffer.from(text, "utf8")).digest("base64"));
    expect(invoiceHash(text)).toHaveLength(44);
  });
});

// C14N 1.1 as libxml2 does it, an implementation independent of this one.
const hasXmllint = spawnSync("xmllint", ["--version"]).status === 0;

describe("canonical form", () => {
  it.skipIf(!hasXmllint)("is what xmllint --c14n11 makes of the unsigned XML", () => {
    const awkward = "شركة المثال <A & B> \"double\" 'single' next\u0085line\u2028separator\ttab";
    const unsigned = buildInvoiceXml(
      standard({
        note: awkward,
        seller: { ...seller, name: awkward },
        lines: [{ name: awkward, quantity: 1.5, unitPrice: 333, discount: 1, vatRate: 15 }],
      }),
    );
    const path = join(directory, "unsigned.xml");
    writeFileSync(path, unsigned);
    const result = spawnSync("xmllint", ["--nonet", "--c14n11", path]);
    expect(result.status).toBe(0);
    expect(result.stdout.toString("utf8")).toBe(unsigned);
  });
});

describe("parseCertificate", () => {
  it("reads what the signature block and the QR need", () => {
    const parsed = parseCertificate(certificate);
    expect(parsed.digest).toBe(base64Hex(certificate));
    // Most specific first: the reverse of the order in the certificate.
    expect(parsed.issuer).toBe("CN=Test Issuing CA, DC=example, DC=local");
    expect(parsed.serial).toBe(BigInt(`0x${SERIAL_HEX}`).toString(10));
    expect(parsed.publicKeySpki.equals(publicKeySpki)).toBe(true);
    expect(parsed.publicKeySpki).toHaveLength(88);
    // The signature is the last thing in a certificate, so its bytes end the DER.
    const der = Buffer.from(certificate, "base64");
    expect(parsed.signature[0]).toBe(0x30);
    expect(der.subarray(der.length - parsed.signature.length).equals(parsed.signature)).toBe(true);
    expect(parsed.notBefore.getTime()).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(parsed.notAfter.getTime() - parsed.notBefore.getTime()).toBe(2 * 86_400_000);
  });

  it.each([
    ["one zero byte", [0x00]],
    ["another DER value", [0x05, 0x00]],
    ["a cut value", [0x00, 0x05, 0x01]],
  ])("refuses a certificate followed by %s", (_, extra) => {
    const longer = Buffer.concat([Buffer.from(certificate, "base64"), Buffer.from(extra)]).toString("base64");
    expect(() => parseCertificate(longer)).toThrow(/base64 DER of an X\.509 certificate/);
  });

  it("refuses anything that is not the base64 of a certificate, without repeating it", () => {
    const pem = `-----BEGIN CERTIFICATE-----\n${certificate}\n-----END CERTIFICATE-----`;
    for (const bad of ["", "SECRETSECRETSECRET", pem, Buffer.from(pem).toString("base64")]) {
      expect(() => parseCertificate(bad)).toThrow(/certificate/i);
      try {
        parseCertificate(bad);
      } catch (error) {
        expect((error as Error).message).not.toContain("SECRET");
        expect((error as Error).message).not.toContain(certificate);
      }
    }
  });
});

describe("QR code", () => {
  const fields = {
    sellerName: "Example Seller",
    vatNumber: "399999999900003",
    timestamp: "2026-12-01T13:45:00",
    total: "230.00",
    vatTotal: "30.00",
    hash: "aGFzaA==",
    signature: "c2lnbmF0dXJl",
    publicKey: Buffer.from([1, 2, 3]),
    certificateSignature: Buffer.from([0x30, 0x45]),
  };

  it("round-trips tags 1 to 9 in order", () => {
    const tags = decodeQr(encodeQr(fields));
    expect([...tags.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect([1, 2, 3, 4, 5, 6, 7].map((tag) => tags.get(tag)!.toString("utf8"))).toEqual([
      fields.sellerName,
      fields.vatNumber,
      fields.timestamp,
      fields.total,
      fields.vatTotal,
      fields.hash,
      fields.signature,
    ]);
    expect(tags.get(8)!.equals(fields.publicKey)).toBe(true);
    expect(tags.get(9)!.equals(fields.certificateSignature)).toBe(true);
  });

  it.each([
    ["127 bytes", "A".repeat(127), [127]],
    ["128 bytes", "A".repeat(128), [0x81, 128]],
    ["an Arabic name over 127 bytes", "ش".repeat(100), [0x81, 200]],
    ["over 255 bytes", "ش".repeat(150), [0x82, 0x01, 0x2c]],
  ])("writes a BER length for %s", (_, sellerName, length) => {
    const encoded = encodeQr({ ...fields, sellerName });
    const bytes = Buffer.from(encoded, "base64");
    expect([...bytes.subarray(0, 1 + length.length)]).toEqual([1, ...length]);
    expect(decodeQr(encoded).get(1)!.toString("utf8")).toBe(sellerName);
    expect(decodeQr(encoded).get(2)!.toString("utf8")).toBe(fields.vatNumber);
  });

  it("refuses a QR longer than 1000 characters", () => {
    expect(() => encodeQr({ ...fields, sellerName: "ش".repeat(500) })).toThrow(/1000/);
  });

  it("refuses a record that is cut short", () => {
    const bytes = Buffer.from(encodeQr(fields), "base64");
    expect(() => decodeQr(bytes.subarray(0, bytes.length - 1).toString("base64"))).toThrow();
  });
});

describe("signInvoice", () => {
  it("inserts the three blocks and nothing else", () => {
    const model = standard();
    const signed = signInvoice(model, material, SIGNED_AT);
    const unsigned = buildInvoiceXml(model);
    expect(signed.xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<Invoice xmlns=')).toBe(true);
    expect(signed.xml).toContain('CommonExtensionComponents-2"><ext:UBLExtensions>\n');
    expect(stripped(signed.xml)).toBe(unsigned);
    expect(signed.hash).toBe(invoiceHash(unsigned));
    expect(signed.hash).toBe(invoiceHash(stripped(signed.xml)));
    expect(signed.totals.taxInclusive).toBe(23000);
  });

  it("writes the QR reference and cac:Signature exactly, before the supplier", () => {
    const signed = signInvoice(standard(), material, SIGNED_AT);
    expect(signed.xml).toContain(
      `<cac:AdditionalDocumentReference><cbc:ID>QR</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${signed.qr}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference><cac:Signature><cbc:ID>urn:oasis:names:specification:ubl:signature:Invoice</cbc:ID><cbc:SignatureMethod>urn:oasis:names:specification:ubl:dsig:enveloped:xades</cbc:SignatureMethod></cac:Signature><cac:AccountingSupplierParty>`,
    );
  });

  it("writes the signature block byte for byte", () => {
    const signed = signInvoice(standard(), material, SIGNED_AT);
    const block = `<ext:UBLExtensions>${between(signed.xml, "<ext:UBLExtensions>", "</ext:UBLExtensions>")}</ext:UBLExtensions>`;
    const found = values(signed.xml);
    expect(block).toBe(fill(EXTENSIONS_TEMPLATE, found));
    expect(found).toMatchObject({
      INVOICE_HASH: signed.hash,
      CERT_DIGEST: base64Hex(certificate),
      CERTIFICATE_BASE64: certificate,
      SIGNING_TIME: `${SIGNED_AT.toISOString().slice(0, 19)}Z`,
      ISSUER: "CN=Test Issuing CA, DC=example, DC=local",
      SERIAL: BigInt(`0x${SERIAL_HEX}`).toString(10),
    });
    expect(found.SIGNED_PROPERTIES_DIGEST).toBe(base64Hex(fill(SIGNED_PROPERTIES_TEMPLATE, found)));
    expect(SIGNED_PROPERTIES_TEMPLATE.match(new RegExp(`xmlns:ds="${DS}"`, "g"))).toHaveLength(4);
  });

  it("signs the 32 raw hash bytes", () => {
    const signed = signInvoice(standard(), material, SIGNED_AT);
    const signature = Buffer.from(values(signed.xml).SIGNATURE!, "base64");
    const hash = Buffer.from(signed.hash, "base64");
    expect(hash).toHaveLength(32);
    expect(verify("sha256", hash, { key: createPublicKey(privateKey), dsaEncoding: "der" }, signature)).toBe(true);
  });

  it.each([
    ["a standard invoice", standard()],
    ["a simplified invoice", simplified()],
    [
      "a credit note",
      standard({
        kind: "381",
        number: "CRN-000002",
        supplyDate: undefined,
        reference: { number: "INV-000001", issueDate: "2026-12-01", reason: "Goods returned" },
      }),
    ],
    [
      "awkward text",
      simplified({ seller: { ...seller, name: 'شركة <A & B> "$&" $1\tEST' }, note: "</ext:UBLExtensions>" }),
    ],
  ])("puts tags 1 to 9 of %s in the QR", (_, model) => {
    const signed = signInvoice(model, material, SIGNED_AT);
    const tags = decodeQr(signed.qr);
    expect([...tags.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const text = (tag: number) => tags.get(tag)!.toString("utf8");
    expect(text(1)).toBe(model.seller.name.replace(/\t/g, " "));
    expect(text(2)).toBe("399999999900003");
    expect(text(3)).toBe("2026-12-01T13:45:00");
    expect(text(4)).toBe("230.00");
    expect(text(5)).toBe("30.00");
    expect(text(6)).toBe(signed.hash);
    expect(text(7)).toBe(values(signed.xml).SIGNATURE);
    expect(tags.get(8)!.equals(publicKeySpki)).toBe(true);
    expect(tags.get(9)!.equals(parseCertificate(certificate).signature)).toBe(true);
    expect(verifySignedXml(signed.xml)).toEqual({ ok: true, hash: signed.hash });
    expect(qrFromXml(signed.xml)).toBe(signed.qr);
    expect(stripped(signed.xml)).toBe(buildInvoiceXml(model));
  });

  it("puts a seller name longer than 127 bytes in the QR", () => {
    const name = "شركة التوريدات التجارية ".repeat(5).trim();
    expect(Buffer.byteLength(name)).toBeGreaterThan(127);
    const signed = signInvoice(simplified({ seller: { ...seller, name } }), material, SIGNED_AT);
    expect(decodeQr(signed.qr).get(1)!.toString("utf8")).toBe(name);
  });

  it("refuses to return a document whose signature does not match the certificate", () => {
    const other = throwaway("other");
    expect(() => signInvoice(standard(), { certificate, signSha256: signWith(other.key) }, SIGNED_AT)).toThrow(
      /does not match the certificate/,
    );
  });

  it("signs at the first and last second of the certificate's validity, and now", () => {
    const { notBefore, notAfter } = parseCertificate(certificate);
    for (const at of [notBefore, notAfter]) expect(() => signInvoice(standard(), material, at)).not.toThrow();
    expect(() => signInvoice(standard(), material)).not.toThrow();
  });

  it.each([
    ["not yet valid", "notBefore", -1000],
    ["expired", "notAfter", 1000],
  ] as const)("does not sign with a certificate that is %s", (_, edge, offset) => {
    const at = new Date(parseCertificate(certificate)[edge].getTime() + offset);
    let used = false;
    const signSha256 = (data: Buffer) => {
      used = true;
      return signWith(privateKey)(data);
    };
    expect(() => signInvoice(standard(), { certificate, signSha256 }, at)).toThrow(/not valid at the signing time/);
    expect(used).toBe(false);
  });

  it("fits the longest seller name and the largest amounts into the QR", () => {
    const signed = signInvoice(
      simplified({
        seller: { ...seller, name: "ش".repeat(180) },
        lines: [{ name: "Example product", quantity: 1, unitPrice: 8_695_652_173_912, discount: 0, vatRate: 15 }],
      }),
      material,
      SIGNED_AT,
    );
    expect(signed.totals.taxInclusive).toBe(9_999_999_999_999);
    expect(signed.qr.length).toBeLessThanOrEqual(1000);
  });

  it("refuses an invalid model", () => {
    expect(() => signInvoice(standard({ lines: [] }), material, SIGNED_AT)).toThrow(/Invalid tax document/);
  });
});

describe("verifySignedXml", () => {
  let signed: ReturnType<typeof signInvoice>;
  beforeAll(() => {
    signed = signInvoice(standard(), material, SIGNED_AT);
  });

  const failsFor = (changed: string) => {
    expect(changed).not.toBe(signed.xml);
    expect(verifySignedXml(changed).ok).toBe(false);
  };

  it("fails after any one-character change in an amount", () => {
    const amounts = [...signed.xml.matchAll(/currencyID="SAR">([0-9.]+)</g)];
    expect(amounts.length).toBeGreaterThan(10);
    for (const amount of amounts) {
      const start = amount.index + amount[0].indexOf(">") + 1;
      for (let at = start; at < start + amount[1]!.length; at += 1) {
        const other = signed.xml[at] === "7" ? "8" : "7";
        failsFor(signed.xml.slice(0, at) + other + signed.xml.slice(at + 1));
      }
    }
  });

  it.each([
    "<ds:SignatureValue>",
    "<ds:X509Certificate>",
    "<xades:SigningTime>",
    "<ds:X509IssuerName>",
    "<ds:X509SerialNumber>",
    "<ds:DigestValue>",
    'mimeCode="text/plain">',
    "<cbc:RegistrationName>",
  ])("fails after a one-character change after %s", (marker) => {
    // The last occurrence of the mimeCode marker is the QR, the first is the previous hash.
    const found = marker.startsWith("mimeCode") ? signed.xml.lastIndexOf(marker) : signed.xml.indexOf(marker);
    const at = found + marker.length + 8;
    const other = signed.xml[at] === "A" ? "B" : "A";
    failsFor(signed.xml.slice(0, at) + other + signed.xml.slice(at + 1));
  });

  it("fails when anything is added to the parts left out of the hash", () => {
    failsFor(signed.xml.replace("</ext:ExtensionContent>", "<x/></ext:ExtensionContent>"));
    failsFor(signed.xml.replace("</cac:Signature>", "<cbc:ID>x</cbc:ID></cac:Signature>"));
  });

  it("says no, without throwing, to documents that are not signed", () => {
    for (const xml of ["", "<Invoice></Invoice>", buildInvoiceXml(standard()), "not xml"]) {
      expect(verifySignedXml(xml).ok).toBe(false);
    }
  });
});

describe("qrFromXml", () => {
  it("reads a reformatted cleared invoice", () => {
    const cleared = `<?xml version="1.0"?>
<Invoice>
  <cac:AdditionalDocumentReference>
    <cbc:ID>PIH</cbc:ID>
    <cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">UElI</cbc:EmbeddedDocumentBinaryObject></cac:Attachment>
  </cac:AdditionalDocumentReference>
  <cac:AdditionalDocumentReference>
    <cbc:ID>QR</cbc:ID>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject filename="qr" mimeCode="text/plain">
        UVI=
      </cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>
</Invoice>`;
    expect(qrFromXml(cleared)).toBe("UVI=");
  });

  it("is null when there is no QR", () => {
    expect(qrFromXml(buildInvoiceXml(standard()))).toBeNull();
    expect(qrFromXml("")).toBeNull();
  });
});
