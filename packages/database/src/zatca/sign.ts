/**
 * Signing a simplified or standard document, the way ZATCA checks it. Two things
 * depart from XMLDSig: the signature is over the 32 bytes of the invoice hash,
 * not over SignedInfo, and the certificate and SignedProperties digests are the
 * base64 of the hex.
 *
 * The inserted blocks are fixed text. Their whitespace is digested, and nothing
 * may separate them from their neighbours: removing them has to give back the
 * unsigned document byte for byte.
 */
import { createHash, verify, X509Certificate } from "node:crypto";
import { base64HexSha256, parseCertificate } from "./cert";
import { SIGNATURE_INSERT_BEFORE, buildInvoiceXml } from "./invoice-xml";
import { computeTotals, type ZatcaDocumentModel, type ZatcaTotals } from "./model";
import { encodeQr } from "./qr";
import { el, serialize } from "./xml";

export type SigningMaterial = {
  /** The CSID certificate: base64 DER, no PEM lines. */
  certificate: string;
  /** ECDSA over SHA-256 of the data, DER encoded. */
  signSha256(data: Buffer): Buffer;
};

const DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';
const SHA256 = "http://www.w3.org/2001/04/xmlenc#sha256";
const XADES = "http://uri.etsi.org/01903/v1.3.2#";
const DSIG = "http://www.w3.org/2000/09/xmldsig#";

/** Base64 of the SHA-256 of the canonical, unsigned document. */
export function invoiceHash(unsignedXml: string): string {
  return createHash("sha256").update(unsignedXml, "utf8").digest("base64");
}

type SignedProperties = { signingTime: string; certificateDigest: string; issuer: string; serial: string };

/**
 * The XAdES signed properties. As embedded, the namespaces are inherited; what is
 * digested declares xades on the root and ds on every ds element.
 */
function signedProperties(values: SignedProperties, standalone: boolean): string {
  const xades = standalone ? ` xmlns:xades="${XADES}"` : "";
  const ds = standalone ? ` xmlns:ds="${DSIG}"` : "";
  const text = (name: string, value: string) => serialize(el(name, value)).replace(">", `${ds}>`);
  return `<xades:SignedProperties${xades} Id="xadesSignedProperties">
                                    <xades:SignedSignatureProperties>
                                        <xades:SigningTime>${values.signingTime}</xades:SigningTime>
                                        <xades:SigningCertificate>
                                            <xades:Cert>
                                                <xades:CertDigest>
                                                    <ds:DigestMethod${ds} Algorithm="${SHA256}"/>
                                                    ${text("ds:DigestValue", values.certificateDigest)}
                                                </xades:CertDigest>
                                                <xades:IssuerSerial>
                                                    ${text("ds:X509IssuerName", values.issuer)}
                                                    ${text("ds:X509SerialNumber", values.serial)}
                                                </xades:IssuerSerial>
                                            </xades:Cert>
                                        </xades:SigningCertificate>
                                    </xades:SignedSignatureProperties>
                                </xades:SignedProperties>`;
}

function extensions(
  values: SignedProperties & { hash: string; signature: string; certificate: string },
): string {
  const propertiesDigest = base64HexSha256(signedProperties(values, true));
  return `<ext:UBLExtensions>
    <ext:UBLExtension>
        <ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>
        <ext:ExtensionContent>
            <sig:UBLDocumentSignatures xmlns:sig="urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2" xmlns:sac="urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2" xmlns:sbc="urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2">
                <sac:SignatureInformation>
                    <cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>
                    <sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>
                    <ds:Signature xmlns:ds="${DSIG}" Id="signature">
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
                                <ds:DigestMethod Algorithm="${SHA256}"/>
                                <ds:DigestValue>${values.hash}</ds:DigestValue>
                            </ds:Reference>
                            <ds:Reference Type="http://www.w3.org/2000/09/xmldsig#SignatureProperties" URI="#xadesSignedProperties">
                                <ds:DigestMethod Algorithm="${SHA256}"/>
                                <ds:DigestValue>${propertiesDigest}</ds:DigestValue>
                            </ds:Reference>
                        </ds:SignedInfo>
                        <ds:SignatureValue>${values.signature}</ds:SignatureValue>
                        <ds:KeyInfo>
                            <ds:X509Data>
                                <ds:X509Certificate>${values.certificate}</ds:X509Certificate>
                            </ds:X509Data>
                        </ds:KeyInfo>
                        <ds:Object>
                            <xades:QualifyingProperties xmlns:xades="${XADES}" Target="signature">
                                ${signedProperties(values, false)}
                            </xades:QualifyingProperties>
                        </ds:Object>
                    </ds:Signature>
                </sac:SignatureInformation>
            </sig:UBLDocumentSignatures>
        </ext:ExtensionContent>
    </ext:UBLExtension>
</ext:UBLExtensions>`;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (value: string): string =>
  value.replace(/&(#x[0-9A-Fa-f]+|#\d+|amp|lt|gt|quot|apos);/g, (_, name: string) =>
    name.startsWith("#") ? String.fromCodePoint(Number(`0${name.slice(1)}`)) : ENTITIES[name]!,
  );

/** The first match's group, still escaped. */
function capture(xml: string, pattern: RegExp): string {
  const value = pattern.exec(xml)?.[1];
  if (value === undefined) throw new Error("The document is missing a field the signature needs");
  return value;
}

/** The signed document for these canonical unsigned bytes, certificate, signature and time. */
function assemble(
  unsigned: string,
  signed: { certificate: string; signature: string; signingTime: string },
): { xml: string; qr: string } {
  const certificate = parseCertificate(signed.certificate);
  const hash = invoiceHash(unsigned);
  const supplier = capture(unsigned, /<cac:AccountingSupplierParty>([\s\S]*?)<\/cac:AccountingSupplierParty>/);
  // Read from the document itself, so the QR cannot disagree with it. The first
  // IssueDate, IssueTime and TaxTotal are the document's own.
  const qr = encodeQr({
    sellerName: unescapeXml(capture(supplier, /<cbc:RegistrationName>([^<]*)</)),
    vatNumber: capture(supplier, /<cbc:CompanyID>([^<]*)</),
    timestamp: `${capture(unsigned, /<cbc:IssueDate>([^<]*)</)}T${capture(unsigned, /<cbc:IssueTime>([^<]*)</)}`,
    total: capture(unsigned, /<cbc:TaxInclusiveAmount currencyID="SAR">([^<]*)</),
    vatTotal: capture(unsigned, /<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">([^<]*)</),
    hash,
    signature: signed.signature,
    publicKey: certificate.publicKeySpki,
    certificateSignature: certificate.signature,
  });
  const block = extensions({
    hash,
    signature: signed.signature,
    certificate: signed.certificate,
    signingTime: signed.signingTime,
    certificateDigest: certificate.digest,
    issuer: certificate.issuer,
    serial: certificate.serial,
  });
  const afterRoot = unsigned.indexOf(">") + 1;
  const beforeSupplier = unsigned.indexOf(SIGNATURE_INSERT_BEFORE);
  const references =
    `<cac:AdditionalDocumentReference><cbc:ID>QR</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${qr}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>` +
    "<cac:Signature><cbc:ID>urn:oasis:names:specification:ubl:signature:Invoice</cbc:ID><cbc:SignatureMethod>urn:oasis:names:specification:ubl:dsig:enveloped:xades</cbc:SignatureMethod></cac:Signature>";
  const xml = [
    DECLARATION,
    unsigned.slice(0, afterRoot),
    block,
    unsigned.slice(afterRoot, beforeSupplier),
    references,
    unsigned.slice(beforeSupplier),
  ].join("");
  return { xml, qr };
}

/**
 * Checks a document this module signed: everything outside the hash is rebuilt
 * from the rest and compared byte for byte, then the signature is verified with
 * the certificate's key. A document laid out differently does not pass.
 *
 * This proves that the document is consistent with the certificate inside it, not
 * that the certificate is trusted: its issuer, validity and revocation are not
 * checked, so a document signed with anyone's own key passes too.
 */
export function verifySignedXml(xml: string): { ok: boolean; hash: string } {
  const unsigned = xml
    .replace(DECLARATION, "")
    .replace(/<ext:UBLExtensions>[\s\S]*?<\/ext:UBLExtensions>/g, "")
    .replace(/<cac:Signature>[\s\S]*?<\/cac:Signature>/g, "")
    .replace(/<cac:AdditionalDocumentReference><cbc:ID>QR<\/cbc:ID>[\s\S]*?<\/cac:AdditionalDocumentReference>/g, "");
  const hash = invoiceHash(unsigned);
  try {
    const certificate = capture(xml, /<ds:X509Certificate>([^<]*)</);
    const signature = capture(xml, /<ds:SignatureValue>([^<]*)</);
    const signingTime = capture(xml, /<xades:SigningTime>([^<]*)</);
    const ok =
      assemble(unsigned, { certificate, signature, signingTime }).xml === xml &&
      verify(
        "sha256",
        Buffer.from(hash, "base64"),
        { key: new X509Certificate(Buffer.from(certificate, "base64")).publicKey, dsaEncoding: "der" },
        Buffer.from(signature, "base64"),
      );
    return { ok, hash };
  } catch {
    return { ok: false, hash };
  }
}

/** The QR of a signed or ZATCA-cleared document, however it is indented; null if it has none. */
export function qrFromXml(xml: string): string | null {
  for (const [reference] of xml.matchAll(
    /<cac:AdditionalDocumentReference\b[\s\S]*?<\/cac:AdditionalDocumentReference>/g,
  )) {
    if (!/<cbc:ID\b[^>]*>\s*QR\s*<\/cbc:ID>/.test(reference)) continue;
    return /<cbc:EmbeddedDocumentBinaryObject\b[^>]*>([^<]*)</.exec(reference)?.[1]?.trim() || null;
  }
  return null;
}

/** Builds, signs and self-checks a document. The bytes returned are the ones to store and send. */
export function signInvoice(
  model: ZatcaDocumentModel,
  material: SigningMaterial,
  signedAt: Date = new Date(),
): { xml: string; hash: string; qr: string; totals: ZatcaTotals } {
  const unsigned = buildInvoiceXml(model);
  const hash = invoiceHash(unsigned);
  const { notBefore, notAfter } = parseCertificate(material.certificate);
  if (signedAt < notBefore || signedAt > notAfter) {
    throw new Error("The signing certificate is not valid at the signing time");
  }
  const { xml, qr } = assemble(unsigned, {
    certificate: material.certificate,
    signature: material.signSha256(Buffer.from(hash, "base64")).toString("base64"),
    signingTime: `${signedAt.toISOString().slice(0, 19)}Z`,
  });
  const check = verifySignedXml(xml);
  if (!check.ok || check.hash !== hash) {
    throw new Error("The signed document failed its own check: the signature does not match the certificate");
  }
  return { xml, hash, qr, totals: computeTotals(model) };
}
