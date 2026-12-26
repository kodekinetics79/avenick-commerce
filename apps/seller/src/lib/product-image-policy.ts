/** Client-safe host policy for manufacturer/product imagery entered outside the upload flow. */
export function isTrustedProductImageUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (
      url.hostname === "www.mennekes.org"
      || url.hostname === "avenick.com"
      || url.hostname.endsWith(".avenick.com")
    );
  } catch {
    return false;
  }
}
