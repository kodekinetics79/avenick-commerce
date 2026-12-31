/**
 * The little DER that certificates, certificate requests and the QR need.
 * The QR's TLV records use the same length form, so they are written here too.
 *
 * ponytail: single-byte tags and definite lengths only; nothing else occurs.
 */
export type DerNode = { tag: number; content: Buffer };

export function derTlv(tag: number, content: Buffer): Buffer {
  const length: number[] = [];
  for (let left = content.length; left > 0; left = Math.floor(left / 256)) length.unshift(left % 256);
  const header = content.length < 128 ? [tag, content.length] : [tag, 0x80 | length.length, ...length];
  return Buffer.concat([Buffer.from(header), content]);
}

/** The records laid end to end in `data`. Throws when the last one is cut short. */
export function derRead(data: Buffer): DerNode[] {
  const nodes: DerNode[] = [];
  let at = 0;
  const byte = (): number => {
    const value = data[at++];
    if (value === undefined) throw new RangeError("The encoded data is cut short");
    return value;
  };
  while (at < data.length) {
    const tag = byte();
    let length = byte();
    if (length >= 128) {
      let count = length - 128;
      for (length = 0; count > 0; count -= 1) length = length * 256 + byte();
    }
    if (at + length > data.length) throw new RangeError("The encoded data is cut short");
    nodes.push({ tag, content: data.subarray(at, at + length) });
    at += length;
  }
  return nodes;
}

export const derSequence = (...parts: Buffer[]): Buffer => derTlv(0x30, Buffer.concat(parts));
export const derSet = (...parts: Buffer[]): Buffer => derTlv(0x31, Buffer.concat(parts));
export const derOctetString = (content: Buffer): Buffer => derTlv(0x04, content);
/** A bit string of whole bytes: no unused bits. */
export const derBitString = (content: Buffer): Buffer => derTlv(0x03, Buffer.concat([Buffer.from([0]), content]));
export const derUtf8String = (value: string): Buffer => derTlv(0x0c, Buffer.from(value, "utf8"));
export const derPrintableString = (value: string): Buffer => derTlv(0x13, Buffer.from(value, "ascii"));

export function derOid(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split(".").map(Number);
  const bytes = [first * 40 + second, ...rest].flatMap((arc) => {
    const base128 = [arc % 128];
    for (let left = Math.floor(arc / 128); left > 0; left = Math.floor(left / 128)) {
      base128.unshift(128 + (left % 128));
    }
    return base128;
  });
  return derTlv(0x06, Buffer.from(bytes));
}
