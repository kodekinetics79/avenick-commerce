import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { encodeQr } from "../qr-matrix";

/** ISO/IEC 18004: the most bytes each version holds in byte mode at level M, versions 1 to 40. */
const CAPACITY = [
  14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560, 624, 666,
  711, 779, 857, 911, 997, 1059, 1125, 1190, 1264, 1370, 1452, 1538, 1628, 1722, 1809, 1911, 1989, 2099, 2213, 2331,
];

/** The standard's format strings for level M, masks 0 to 7. */
const FORMAT_M = [
  "101010000010010", "101000100100101", "101111001111100", "101101101001011",
  "100010111111001", "100000011001110", "100111110010111", "100101010100000",
];

const size = (version: number) => 17 + 4 * version;
const bytes = (n: number) => "a".repeat(n);
const at = (matrix: boolean[][], x: number, y: number) => matrix[y]![x]!;

/** A square block of modules as rows of # and . */
const block = (matrix: boolean[][], x: number, y: number, side: number) =>
  Array.from({ length: side }, (_, dy) =>
    Array.from({ length: side }, (_, dx) => (at(matrix, x + dx, y + dy) ? "#" : ".")).join(""),
  );

const FINDER = ["#######", "#.....#", "#.###.#", "#.###.#", "#.###.#", "#.....#", "#######"];
const ALIGNMENT = ["#####", "#...#", "#.#.#", "#...#", "#####"];

describe("encodeQr", () => {
  it("picks the smallest version that holds the bytes, at every boundary", () => {
    CAPACITY.forEach((capacity, index) => {
      const version = index + 1;
      const full = encodeQr(bytes(capacity));
      expect(full.length, `version ${version} full`).toBe(size(version));
      expect(full.every((row) => row.length === size(version))).toBe(true);
      if (version < 40) expect(encodeQr(bytes(capacity + 1)).length, `version ${version} + 1`).toBe(size(version + 1));
    });
  });

  it("counts UTF-8 bytes, not characters", () => {
    expect(encodeQr("ع".repeat(7)).length).toBe(size(1));
    expect(encodeQr("ع".repeat(8)).length).toBe(size(2));
  });

  it("throws when the text does not fit version 40", () => {
    expect(() => encodeQr(bytes(2332))).toThrow(/too long/i);
    expect(() => encodeQr("ع".repeat(1166))).toThrow(/too long/i);
  });

  it.each([1, 2, 7, 27, 40])("draws the finder, timing and dark modules of version %i", (version) => {
    const m = encodeQr(bytes(CAPACITY[version - 1]!));
    const n = m.length;
    expect(block(m, 0, 0, 7)).toEqual(FINDER);
    expect(block(m, n - 7, 0, 7)).toEqual(FINDER);
    expect(block(m, 0, n - 7, 7)).toEqual(FINDER);
    for (let i = 0; i < 8; i++) {
      // The light separators round each finder.
      for (const [x, y] of [[i, 7], [7, i], [n - 1 - i, 7], [n - 8, i], [i, n - 8], [7, n - 1 - i]] as const) {
        expect(at(m, x, y), `separator ${x},${y}`).toBe(false);
      }
    }
    for (let i = 8; i < n - 8; i++) {
      expect(at(m, i, 6)).toBe(i % 2 === 0);
      expect(at(m, 6, i)).toBe(i % 2 === 0);
    }
    expect(at(m, 8, n - 8)).toBe(true);
  });

  it.each([
    [2, [6, 18]],
    [7, [6, 22, 38]],
    [32, [6, 34, 60, 86, 112, 138]],
    [40, [6, 30, 58, 86, 114, 142, 170]],
  ] as const)("places the alignment patterns of version %i", (version, centres) => {
    const m = encodeQr(bytes(CAPACITY[version - 1]!));
    const last = centres.length - 1;
    centres.forEach((cx, i) => {
      centres.forEach((cy, j) => {
        // The three that would sit on a finder are left out.
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
        expect(block(m, cx - 2, cy - 2, 5), `alignment ${cx},${cy}`).toEqual(ALIGNMENT);
      });
    });
  });

  it.each(["x", "ZATCA test", bytes(40), bytes(500), "ع".repeat(100)])(
    "writes a level M format string twice (%#)",
    (text) => {
      const m = encodeQr(text);
      const n = m.length;
      // Bit 0 first: round the top-left finder, then split between the other two.
      const first = [
        ...[0, 1, 2, 3, 4, 5, 7, 8].map((y) => at(m, 8, y)),
        ...[7, 5, 4, 3, 2, 1, 0].map((x) => at(m, x, 8)),
      ];
      const second = [
        ...Array.from({ length: 8 }, (_, i) => at(m, n - 1 - i, 8)),
        ...Array.from({ length: 7 }, (_, i) => at(m, 8, n - 7 + i)),
      ];
      const word = (bits: boolean[]) => bits.map((bit) => (bit ? "1" : "0")).reverse().join("");
      expect(FORMAT_M).toContain(word(first));
      expect(word(second)).toBe(word(first));
    },
  );

  it.each([
    [7, "000111110010010100"],
    [40, "101000110001101001"],
  ] as const)("writes the version information of version %i twice", (version, expected) => {
    const m = encodeQr(bytes(CAPACITY[version - 1]!));
    const n = m.length;
    const read = (flip: boolean) =>
      Array.from({ length: 18 }, (_, i) => {
        const a = n - 11 + (i % 3);
        const b = Math.floor(i / 3);
        return (flip ? at(m, b, a) : at(m, a, b)) ? "1" : "0";
      })
        .reverse()
        .join("");
    expect(read(false)).toBe(expected);
    expect(read(true)).toBe(expected);
  });

  // Whole symbols, each read back byte for byte by Apple's Vision decoder before
  // its hash was taken. A change here means a symbol has to be decoded again.
  it.each([
    ["QR golden: invoice INV-000001, total 115.00", "fcb8be2f68fafca280839839bcf9cd8d3576c32df1880e1662f6f63e04003b93"],
    ["مورد تجريبي 399999999900003", "5a3dcb5547c158ec7b5defc4f66967dd2f5140f7379f65c2820bd17799de430c"],
    [bytes(122), "e2c80e80b235a56bb02f503ebc95807d91ae2a2d08244b1eba15e14dd8f28df4"],
    ["QWJjZGVmZ2hpams+/0123456789".repeat(20), "d4149e929655baf8388edf4e0828e98d052c866f3d9b47999e03e5d783be9a16"],
    ["0123456789abcdef".repeat(146).slice(0, 2331), "53bf3c8a7315c930600c3bbc3b7a8120df0f0525a26224f8f06112c552b7631d"],
  ])("draws the symbol a decoder has read (%#)", (text, hash) => {
    const rows = encodeQr(text).map((row) => row.map((dark) => (dark ? "1" : "0")).join(""));
    expect(createHash("sha256").update(rows.join("\n")).digest("hex")).toBe(hash);
  });
});
