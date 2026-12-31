import { createDecipheriv, createPublicKey, randomBytes, verify } from "node:crypto";
import { decrypt, encrypt } from "@avenick/utils/crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createSealedKey, openCredential, openSigner, sealCredential, type KeyContext } from "../zatca/keys";

const context: KeyContext = { supplierKey: "seller-example-1", environment: "SANDBOX" };

beforeAll(() => {
  // A throwaway key ring made for this run.
  process.env.PII_ENCRYPTION_KEYS = JSON.stringify({ test: randomBytes(32).toString("base64") });
  process.env.PII_ENCRYPTION_ACTIVE_KEY_ID = "test";
});

afterEach(() => vi.resetModules());

const failure = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    const e = error as Error;
    return `${e.name} ${e.message} ${e.stack} ${String(e.cause ?? "")} ${JSON.stringify(e)}`;
  }
  throw new Error("Expected a failure");
};

/** The test holds the key ring, so it can open the seal and know what must never leak. */
function plaintext(sealed: string): Buffer {
  const parts = JSON.parse(sealed) as { key: string; iv: string; tag: string; data: string };
  const dataKey = Buffer.from(decrypt(parts.key), "base64");
  const decipher = createDecipheriv("aes-256-gcm", dataKey, Buffer.from(parts.iv, "base64"));
  decipher.setAAD(Buffer.from(`zatca|${context.supplierKey}|${context.environment}`));
  decipher.setAuthTag(Buffer.from(parts.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(parts.data, "base64")), decipher.final()]);
}

describe("sealed signing keys", () => {
  it("opens with the same context and signs with the key it published", () => {
    const { sealed, publicKeySpki } = createSealedKey(context);
    const signer = openSigner(sealed, { ...context });
    expect(signer.publicKeySpki.equals(publicKeySpki)).toBe(true);
    expect(publicKeySpki).toHaveLength(88);
    const publicKey = createPublicKey({ key: publicKeySpki, format: "der", type: "spki" });
    expect(publicKey.asymmetricKeyDetails?.namedCurve).toBe("secp256k1");
    const data = Buffer.from("data to sign");
    const signature = signer.signSha256(data);
    expect(signature[0]).toBe(0x30);
    expect(verify("sha256", data, { key: publicKey, dsaEncoding: "der" }, signature)).toBe(true);
    expect(Object.keys(signer).sort()).toEqual(["publicKeySpki", "signSha256"]);
  });

  it("opens the key inside each signature, so none is held between calls", async () => {
    const actual = await vi.importActual<typeof import("@avenick/utils/crypto")>("@avenick/utils/crypto");
    const unwrap = vi.fn(actual.decrypt);
    vi.doMock("@avenick/utils/crypto", () => ({ ...actual, decrypt: unwrap }));
    try {
      vi.resetModules();
      const counted = await import("../zatca/keys");
      const signer = counted.openSigner(counted.createSealedKey(context).sealed, context);
      unwrap.mockClear();
      signer.signSha256(Buffer.from("first"));
      signer.signSha256(Buffer.from("second"));
      expect(unwrap).toHaveBeenCalledTimes(2);
    } finally {
      vi.doUnmock("@avenick/utils/crypto");
    }
  });

  it("stores only ciphertext, with a data key wrapped by the application key", () => {
    const first = createSealedKey(context);
    const second = createSealedKey(context);
    const key = plaintext(first.sealed);
    expect(first.sealed).not.toContain(key.toString("base64").slice(8, 48));
    expect(first.sealed).not.toContain(key.toString("hex").slice(8, 48));
    const [a, b] = [first, second].map(({ sealed }) => JSON.parse(sealed) as { key: string; iv: string });
    expect(a!.key.startsWith("enc:v1:test:")).toBe(true);
    expect(a!.key).not.toBe(b!.key);
    expect(a!.iv).not.toBe(b!.iv);
    expect(decrypt(a!.key)).not.toBe(decrypt(b!.key));
    expect(first.publicKeySpki.equals(second.publicKeySpki)).toBe(false);
  });

  it("refuses another supplier, another environment and any tampering, without leaking the key", () => {
    const { sealed } = createSealedKey(context);
    const parts = JSON.parse(sealed) as { key: string; iv: string; tag: string; data: string };
    const flip = (value: string) => value.slice(0, 4) + (value[4] === "A" ? "B" : "A") + value.slice(5);
    const tampered = (change: Partial<typeof parts>) => () =>
      openSigner(JSON.stringify({ ...parts, ...change }), context);
    const messages = [
      failure(() => openSigner(sealed, { ...context, supplierKey: "seller-example-2" })),
      failure(() => openSigner(sealed, { ...context, environment: "PRODUCTION" })),
      failure(tampered({ data: flip(parts.data) })),
      failure(tampered({ tag: flip(parts.tag) })),
      failure(tampered({ tag: parts.tag.slice(0, 8) })),
      // The data key must be wrapped: a plain one is not accepted.
      failure(tampered({ key: decrypt(parts.key) })),
      failure(() => openSigner("not a sealed key", context)),
      failure(() => openSigner("{}", context)),
    ];
    const key = plaintext(sealed);
    const secrets = [
      key.toString("base64").slice(16, 48),
      key.toString("hex").slice(32, 64),
      decrypt(parts.key),
      parts.data.slice(0, 32),
    ];
    for (const message of messages) {
      expect(message).toContain("signing key");
      for (const secret of secrets) expect(message).not.toContain(secret);
    }
  });

  it.each([
    ["empty", ""],
    ["blank", "  "],
    ["missing", undefined as unknown as string],
  ])("refuses a supplier key that is %s", (_, supplierKey) => {
    expect(() => createSealedKey({ ...context, supplierKey })).toThrow(/supplier key is required/);
    const { sealed } = createSealedKey(context);
    expect(() => openSigner(sealed, { ...context, supplierKey })).toThrow(/supplier key is required/);
  });

  it("fails closed when encryption is not configured", async () => {
    const { sealed } = createSealedKey(context);
    const saved = process.env.PII_ENCRYPTION_KEYS;
    delete process.env.PII_ENCRYPTION_KEYS;
    try {
      vi.resetModules();
      const fresh = await import("../zatca/keys");
      expect(() => fresh.createSealedKey(context)).toThrow(/not configured/);
      expect(() => fresh.openSigner(sealed, context)).toThrow(/not configured/);
    } finally {
      process.env.PII_ENCRYPTION_KEYS = saved;
    }
  });
});

describe("sealed credentials", () => {
  const value = "not-a-real-api-secret";

  it("open for the unit and the field they were sealed for, and nowhere else", () => {
    const sealed = sealCredential(value, context, "secret");
    expect(sealed).not.toContain(value);
    expect(openCredential(sealed, { ...context }, "secret")).toBe(value);

    const elsewhere = [
      () => openCredential(sealed, { ...context, supplierKey: "seller-example-2" }, "secret"),
      () => openCredential(sealed, { ...context, environment: "SIMULATION" }, "secret"),
      () => openCredential(sealed, context, "token"),
    ];
    for (const open of elsewhere) expect(failure(open)).not.toContain(value);
  });

  it("do not accept a value that was never sealed to a unit", () => {
    expect(() => openCredential(value, context, "secret")).toThrow();
    expect(() => openCredential(encrypt(value), context, "secret")).toThrow();
  });
});
