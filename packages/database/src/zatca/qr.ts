/** The QR's content: base64 of tag, length, value records, tags 1 to 9 in order. */
import { derRead, derTlv } from "./der";

/** The QR rule's limit on the base64 text (rules 3.4.x). */
const MAX_LENGTH = 1000;

export function encodeQr(fields: {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  total: string;
  vatTotal: string;
  hash: string;
  signature: string;
  publicKey: Buffer;
  certificateSignature: Buffer;
}): string {
  // Tags 6 and 7 carry the base64 text; 8 and 9 the raw bytes.
  const values = [
    fields.sellerName,
    fields.vatNumber,
    fields.timestamp,
    fields.total,
    fields.vatTotal,
    fields.hash,
    fields.signature,
    fields.publicKey,
    fields.certificateSignature,
  ];
  const records = values.map((value, index) =>
    derTlv(index + 1, typeof value === "string" ? Buffer.from(value, "utf8") : value),
  );
  const encoded = Buffer.concat(records).toString("base64");
  if (encoded.length > MAX_LENGTH) {
    throw new Error(`The QR code is over ${MAX_LENGTH} characters; the seller name is too long`);
  }
  return encoded;
}

export function decodeQr(base64: string): Map<number, Buffer> {
  return new Map(derRead(Buffer.from(base64, "base64")).map(({ tag, content }) => [tag, content]));
}
