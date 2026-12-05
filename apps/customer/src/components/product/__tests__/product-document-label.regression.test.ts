import { describe, expect, it } from "vitest";

import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";
import { isProductDocumentType } from "../product-facts";

describe("product document labels", () => {
  it("recognises a datasheet as a product document in both storefront languages", () => {
    expect(isProductDocumentType("DATASHEET")).toBe(true);
    expect(en.pdp.seller.document.DATASHEET).toBe("Product data sheet");
    expect(ar.pdp.seller.document.DATASHEET).toBe("ورقة بيانات المنتج");
  });

  it("does not treat seller identity documents as product evidence", () => {
    expect(isProductDocumentType("COMMERCIAL_REGISTRATION")).toBe(false);
  });
});
