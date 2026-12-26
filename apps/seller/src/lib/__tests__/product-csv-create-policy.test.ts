import { describe, expect, it } from "vitest";
import { csvCreateStatus, importBooleanCell } from "../product-csv-create-policy";

describe("new products through CSV import", () => {
  it("maps draft and review cells without ever activating a new listing", () => {
    expect(csvCreateStatus(undefined)).toBe("DRAFT");
    expect(csvCreateStatus("")).toBe("DRAFT");
    expect(csvCreateStatus("DRAFT")).toBe("DRAFT");
    expect(csvCreateStatus("PENDING_REVIEW")).toBe("PENDING_REVIEW");
    expect(csvCreateStatus("SUBMIT_FOR_REVIEW")).toBe("PENDING_REVIEW");
  });

  it.each(["ACTIVE", "INACTIVE", "SUPPRESSED", "SUSPENDED", "REJECTED"])(
    "refuses the seller-chosen creation status %s",
    (status) => {
      expect(() => csvCreateStatus(status)).toThrow(/review/i);
    },
  );

  it("requires an explicit boolean for a supplied channel cell and a safe B2B default when absent", () => {
    expect(importBooleanCell("", true)).toBe(true);
    expect(importBooleanCell(undefined, false)).toBe(false);
    expect(importBooleanCell("true", false)).toBe(true);
    expect(importBooleanCell("FALSE", true)).toBe(false);
    expect(() => importBooleanCell("yes", true)).toThrow(/true or false/i);
  });
});
