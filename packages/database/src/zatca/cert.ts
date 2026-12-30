/** What the signature block and the QR take from the signing certificate (the CSID). */
import { createHash, X509Certificate } from "node:crypto";
import { derRead } from "./der";

/** XAdES digests are the base64 of the lowercase hex, not of the raw hash bytes. */
export function base64HexSha256(text: string): string {
  return Buffer.from(createHash("sha256").update(text, "utf8").digest("hex")).toString("base64");
}

const NOT_A_CERTIFICATE = "The certificate must be base64 DER of an X.509 certificate, without PEM lines";

export function parseCertificate(certificate: string): {
  /** Of the base64 text itself, as it is placed in ds:X509Certificate. */
  digest: string;
  /** Most specific first, joined with ", ". */
  issuer: string;
  /** Decimal. */
  serial: string;
  publicKeySpki: Buffer;
  /** The issuing CA's signature over the certificate, DER. */
  signature: Buffer;
  notBefore: Date;
  notAfter: Date;
} {
  const der = Buffer.from(certificate, "base64");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(certificate) || der[0] !== 0x30) throw new Error(NOT_A_CERTIFICATE);
  let x509: X509Certificate;
  try {
    x509 = new X509Certificate(der);
  } catch {
    throw new Error(NOT_A_CERTIFICATE);
  }
  // OpenSSL ignores whatever follows the certificate.
  if (!x509.raw.equals(der)) throw new Error(NOT_A_CERTIFICATE);
  // Certificate ::= SEQUENCE { tbsCertificate, signatureAlgorithm, signature BIT STRING }
  const bits = derRead(derRead(der)[0]!.content)[2]!.content;
  return {
    digest: base64HexSha256(certificate),
    // Node lists the name in certificate order, one part a line.
    issuer: x509.issuer.split("\n").reverse().join(", "),
    serial: BigInt(`0x${x509.serialNumber}`).toString(10),
    publicKeySpki: x509.publicKey.export({ type: "spki", format: "der" }),
    signature: Buffer.from(bits.subarray(1)),
    notBefore: new Date(x509.validFrom),
    notAfter: new Date(x509.validTo),
  };
}
