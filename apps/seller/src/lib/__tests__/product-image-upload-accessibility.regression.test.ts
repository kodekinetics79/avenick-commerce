import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const productForm = readFileSync(
  resolve(here, "../../components/products/product-form.tsx"),
  "utf8",
);
const sellerConfig = readFileSync(resolve(here, "../../../next.config.mjs"), "utf8");
const customerConfig = readFileSync(
  resolve(here, "../../../../customer/next.config.mjs"),
  "utf8",
);

describe("seller product image upload accessibility", () => {
  it("gives the visually hidden file chooser an accessible name", () => {
    const inputStart = productForm.indexOf("ref={fileRef}");
    const inputEnd = productForm.indexOf("/>", inputStart);

    expect(inputStart).toBeGreaterThan(-1);
    const fileInput = productForm.slice(inputStart, inputEnd);
    expect(fileInput).toContain('type="file"');
    expect(fileInput).toContain('aria-label={t("form.images.dropzoneIdle")}');
  });

  it("allows each browser-upload portal to connect to configured object storage", () => {
    for (const config of [sellerConfig, customerConfig]) {
      expect(config).toContain("const objectStoragePatterns = objectStorageRemotePatterns()");
      expect(config).toContain("const uploadOrigins = imageOriginsFrom(objectStoragePatterns");
      expect(config).toContain("...(backend ? [backend] : []), ...uploadOrigins");
    }
  });
});
