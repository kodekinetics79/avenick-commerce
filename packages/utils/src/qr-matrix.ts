/**
 * A QR Code Model 2 symbol (ISO/IEC 18004): byte mode over the UTF-8 bytes,
 * error correction level M. It is drawn by server and client components, so it
 * uses nothing from Node.
 */

/** Level M, versions 1 to 40: error correction codewords in each block, and the number of blocks. */
const ECC_PER_BLOCK = [
  10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
  26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
];
const BLOCKS = [
  1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
  17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
];

/** The eight data masks: true where the module is flipped. */
const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Multiplication in GF(256) modulo x^8 + x^4 + x^3 + x^2 + 1. */
function multiply(a: number, b: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> bit) & 1) * a;
  }
  return product;
}

/** The Reed-Solomon generator of this degree, without its leading 1. */
function generator(degree: number): number[] {
  const result = [...Array<number>(degree - 1).fill(0), 1];
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) result[j] = multiply(result[j]!, root) ^ (result[j + 1] ?? 0);
    root = multiply(root, 2);
  }
  return result;
}

function remainder(data: number[], divisor: number[]): number[] {
  const result = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    divisor.forEach((coefficient, i) => (result[i]! ^= multiply(coefficient, factor)));
  }
  return result;
}

/** Modules left for codewords once the function patterns are taken out. */
function rawModules(version: number): number {
  let count = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const n = Math.floor(version / 7) + 2;
    count -= (25 * n - 10) * n - 55;
    if (version >= 7) count -= 36;
  }
  return count;
}

const dataCodewords = (version: number) =>
  Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[version - 1]! * BLOCKS[version - 1]!;

/** Mode, length, the bytes, terminator and padding, filling the version. */
function dataBytes(bytes: Uint8Array, version: number): number[] {
  const bits: number[] = [];
  const append = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  const capacity = dataCodewords(version) * 8;
  append(0b0100, 4);
  append(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((byte) => append(byte, 8));
  append(0, Math.min(4, capacity - bits.length));
  append(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) append(pad, 8);
  return Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
}

/** The data split into blocks, each given its error correction, then interleaved. */
function codewords(data: number[], version: number): number[] {
  const count = BLOCKS[version - 1]!;
  const eccLength = ECC_PER_BLOCK[version - 1]!;
  const divisor = generator(eccLength);
  const short = Math.floor(data.length / count);
  const shortBlocks = count - (data.length % count);
  let offset = 0;
  const blocks = Array.from({ length: count }, (_, i) => {
    const block = data.slice(offset, (offset += short + (i < shortBlocks ? 0 : 1)));
    return { block, ecc: remainder(block, divisor) };
  });
  const result: number[] = [];
  for (let i = 0; i <= short; i++) for (const { block } of blocks) if (i < block.length) result.push(block[i]!);
  for (let i = 0; i < eccLength; i++) for (const { ecc } of blocks) result.push(ecc[i]!);
  return result;
}

function alignmentCentres(version: number): number[] {
  if (version === 1) return [];
  const n = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2;
  return [6, ...Array.from({ length: n - 1 }, (_, i) => version * 4 + 10 - (n - 2 - i) * step)];
}

/** `value` followed by its BCH check bits. */
function bch(value: number, polynomial: number, checkBits: number): number {
  let check = value;
  for (let i = 0; i < checkBits; i++) check = (check << 1) ^ ((check >>> (checkBits - 1)) * polynomial);
  return (value << checkBits) | check;
}

/** The score the standard gives a finished symbol; the mask with the lowest is used. */
function penalty(modules: boolean[][]): number {
  const n = modules.length;
  let score = 0;
  let dark = 0;
  const columns = modules.map((_, x) => modules.map((row) => row[x]!));
  for (const line of [...modules, ...columns]) {
    let run = 0;
    for (let i = 0; i < n; i++) {
      run = i > 0 && line[i] === line[i - 1] ? run + 1 : 1;
      // Five in a row scores 3, and each one more scores 1.
      if (run === 5) score += 3;
      else if (run > 5) score += 1;
    }
    // A finder look-alike with four light modules on a side; beyond the edge is light.
    const text = `0000${line.map((m) => (m ? "1" : "0")).join("")}0000`;
    for (const pattern of ["00001011101", "10111010000"]) {
      for (let at = text.indexOf(pattern); at !== -1; at = text.indexOf(pattern, at + 1)) score += 40;
    }
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const colour = modules[y]![x]!;
      if (colour) dark++;
      if (x < n - 1 && y < n - 1 && modules[y]![x + 1] === colour && modules[y + 1]![x] === colour && modules[y + 1]![x + 1] === colour) {
        score += 3;
      }
    }
  }
  // 10 for every whole 5% the dark share is away from half.
  return score + 10 * Math.max(0, Math.ceil(Math.abs(dark * 20 - n * n * 10) / (n * n)) - 1);
}

/** The symbol as rows of modules, `true` dark, with no quiet zone. */
export function encodeQr(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= 40 && 4 + (version < 10 ? 8 : 16) + 8 * bytes.length > 8 * dataCodewords(version)) version++;
  if (version > 40) throw new RangeError(`Too long for a QR code: ${bytes.length} bytes`);

  const size = 17 + 4 * version;
  const grid = () => Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const modules = grid();
  /** Function patterns: data skips them and masks leave them alone. */
  const reserved = grid();
  const set = (x: number, y: number, dark: boolean) => {
    modules[y]![x] = dark;
    reserved[y]![x] = true;
  };

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Finders with their separators, drawn as rings round each centre.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  const centres = alignmentCentres(version);
  for (const cx of centres) {
    for (const cy of centres) {
      // Not where a finder is.
      if ((cx === 6 && (cy === 6 || cy === size - 7)) || (cy === 6 && cx === size - 7)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  if (version >= 7) {
    const info = bch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const dark = ((info >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }
  /** Both copies of the format bits. Level M is 00, so the data is the mask number. */
  const format = (mask: number) => {
    const bits = bch(mask, 0x537, 10) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i < 15; i++) {
      // Round the top-left finder, stepping over the timing patterns.
      if (i < 8) set(8, i < 6 ? i : i + 1, bit(i));
      else set(i === 8 ? 7 : 14 - i, 8, bit(i));
      // Under the top-right finder and beside the bottom-left one.
      if (i < 8) set(size - 1 - i, 8, bit(i));
      else set(8, size - 15 + i, bit(i));
    }
    set(8, size - 8, true);
  };
  format(0); // Reserves the places before the data goes in.

  // Two columns at a time from the right, up then down, skipping the timing column.
  const stream = codewords(dataBytes(bytes, version), version);
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (reserved[y]![x]) continue;
        // The few modules past the last codeword stay light.
        modules[y]![x] = (((stream[index >>> 3] ?? 0) >>> (7 - (index & 7))) & 1) === 1;
        index++;
      }
    }
  }

  const flip = (mask: number) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!reserved[y]![x] && MASKS[mask]!(x, y)) modules[y]![x] = !modules[y]![x];
      }
    }
  };
  let best = 0;
  let lowest = Infinity;
  MASKS.forEach((_, mask) => {
    flip(mask);
    format(mask);
    const score = penalty(modules);
    if (score < lowest) {
      best = mask;
      lowest = score;
    }
    flip(mask); // Undo.
  });
  flip(best);
  format(best);
  return modules;
}
