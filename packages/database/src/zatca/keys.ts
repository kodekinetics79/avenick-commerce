/**
 * A unit's signing key and API credentials, held only as ciphertext (the envelope
 * fallback of the key-custody requirements; a KMS would replace this module).
 *
 * Each value is encrypted with its own data key, bound to the supplier and the
 * environment, and a credential also to which one it is, so a sealed value copied
 * elsewhere does not open. The data key is wrapped with the application's
 * encryption key. Nothing returns the private key, and no error carries any of it
 * or of a credential.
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
export type CredentialField = "token" | "secret";

const CIPHER = "aes-256-gcm";
const TAG_BYTES = 16;

const associatedData = ({ supplierKey, environment }: KeyContext, field?: CredentialField): Buffer =>
  Buffer.from(["zatca", supplierKey, environment, ...(field ? [field] : [])].join("|"), "utf8");

/** A blank supplier would bind a key to no one in particular. */
function requireSupplier({ supplierKey }: KeyContext): void {
  if (!supplierKey?.trim()) throw new Error("A supplier key is required for a signing key");
}

function requireEncryption(): void {
  if (!isEncryptionConfigured()) {
    throw new Error("Encryption is not configured; a signing key or credential cannot be sealed or opened");
  }
}

export function createSealedKey(context: KeyContext): { sealed: string; publicKeySpki: Buffer } {
  requireSupplier(context);
  requireEncryption();
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "secp256k1" });
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" });
  const sealed = seal(pkcs8, associatedData(context));
  pkcs8.fill(0);
  return { sealed, publicKeySpki: publicKey.export({ type: "spki", format: "der" }) };
}

/** Encrypts under a data key of its own, which is wrapped with the application's. */
function seal(plain: Buffer, bound: Buffer): string {
  const dataKey = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv(CIPHER, dataKey, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(bound);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  const sealed: Sealed = {
    key: encrypt(dataKey.toString("base64")),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
  dataKey.fill(0);
  return JSON.stringify(sealed);
}

/** Throws unless this was sealed under exactly this associated data. */
function open(sealed: string, bound: Buffer): Buffer {
  const { key, iv, tag, data } = JSON.parse(sealed) as Sealed;
  // decrypt() passes a plain value through, so require the wrapped form.
  if (!isEncrypted(key)) throw new Error("unwrapped");
  const dataKey = Buffer.from(decrypt(key), "base64");
  const decipher = createDecipheriv(CIPHER, dataKey, Buffer.from(iv, "base64"), { authTagLength: TAG_BYTES });
  decipher.setAAD(bound);
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  const plain = Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]);
  dataKey.fill(0);
  return plain;
}

/** The private key, for the length of one use. Never exported from this module. */
function unseal(sealed: string, context: KeyContext) {
  try {
    const pkcs8 = open(sealed, associatedData(context));
    const privateKey = createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
    pkcs8.fill(0);
    return privateKey;
  } catch {
    // The cause is dropped on purpose: it could quote what was being decrypted.
    throw new Error("Could not open the sealed signing key for this supplier and environment");
  }
}

/** A CSID's token or secret, sealed to the unit that was given it. */
export function sealCredential(value: string, context: KeyContext, field: CredentialField): string {
  requireSupplier(context);
  requireEncryption();
  return seal(Buffer.from(value, "utf8"), associatedData(context, field));
}

export function openCredential(sealed: string, context: KeyContext, field: CredentialField): string {
  requireSupplier(context);
  requireEncryption();
  try {
    return open(sealed, associatedData(context, field)).toString("utf8");
  } catch {
    // As for a key: the cause could quote what was being decrypted.
    throw new Error("Could not open the sealed credential for this supplier and environment");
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
