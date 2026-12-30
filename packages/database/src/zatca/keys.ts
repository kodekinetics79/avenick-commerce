/**
 * A unit's signing key, held only as ciphertext (the envelope fallback of the
 * key-custody requirements; a KMS would replace this module).
 *
 * Each key is encrypted with its own data key, bound to the supplier and the
 * environment, so a sealed value copied to another row does not open. The data
 * key is wrapped with the application's encryption key. Nothing returns the
 * private key, and no error carries any of it.
 */
import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";
import { decrypt, encrypt, isEncrypted, isEncryptionConfigured } from "@avenick/utils/crypto";
import type { ZatcaEnvironmentName } from "./csr";

export type KeyContext = { supplierKey: string; environment: ZatcaEnvironmentName };
type Sealed = { key: string; iv: string; tag: string; data: string };

const CIPHER = "aes-256-gcm";
const TAG_BYTES = 16;

const associatedData = ({ supplierKey, environment }: KeyContext): Buffer =>
  Buffer.from(`zatca|${supplierKey}|${environment}`, "utf8");

/** A blank supplier would bind a key to no one in particular. */
function requireSupplier({ supplierKey }: KeyContext): void {
  if (!supplierKey?.trim()) throw new Error("A supplier key is required for a signing key");
}

function requireEncryption(): void {
  if (!isEncryptionConfigured()) {
    throw new Error("Encryption is not configured; a signing key cannot be sealed or opened");
  }
}

export function createSealedKey(context: KeyContext): { sealed: string; publicKeySpki: Buffer } {
  requireSupplier(context);
  requireEncryption();
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "secp256k1" });
  const dataKey = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv(CIPHER, dataKey, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(associatedData(context));
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" });
  const data = Buffer.concat([cipher.update(pkcs8), cipher.final()]);
  pkcs8.fill(0);
  const sealed: Sealed = {
    key: encrypt(dataKey.toString("base64")),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
  dataKey.fill(0);
  return { sealed: JSON.stringify(sealed), publicKeySpki: publicKey.export({ type: "spki", format: "der" }) };
}

/** The private key, for the length of one use. Never exported from this module. */
function unseal(sealed: string, context: KeyContext) {
  try {
    const { key, iv, tag, data } = JSON.parse(sealed) as Sealed;
    // decrypt() passes a plain value through, so require the wrapped form.
    if (!isEncrypted(key)) throw new Error("unwrapped");
    const dataKey = Buffer.from(decrypt(key), "base64");
    const decipher = createDecipheriv(CIPHER, dataKey, Buffer.from(iv, "base64"), { authTagLength: TAG_BYTES });
    decipher.setAAD(associatedData(context));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    const pkcs8 = Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]);
    const privateKey = createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
    pkcs8.fill(0);
    dataKey.fill(0);
    return privateKey;
  } catch {
    // The cause is dropped on purpose: it could quote what was being decrypted.
    throw new Error("Could not open the sealed signing key for this supplier and environment");
  }
}

/**
 * A signer for one unit. The key is opened here to fail early and to read the
 * public half, then again inside every signature, so none is held in between.
 */
export function openSigner(
  sealed: string,
  context: KeyContext,
): { publicKeySpki: Buffer; signSha256(data: Buffer): Buffer } {
  requireSupplier(context);
  requireEncryption();
  // Copied, so a caller changing its object later cannot change what is opened.
  const bound = { ...context };
  return {
    publicKeySpki: createPublicKey(unseal(sealed, bound)).export({ type: "spki", format: "der" }),
    signSha256: (bytes) => sign("sha256", bytes, { key: unseal(sealed, bound), dsaEncoding: "der" }),
  };
}
