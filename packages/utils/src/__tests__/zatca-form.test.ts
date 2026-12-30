import { describe, expect, it } from "vitest";
import { buyerPatch, creditSourceId, supplyDay, taxProfileFields } from "../zatca-form";

const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.set(name, value);
  return data;
};

describe("the draft form", () => {
  const shown = { "buyer.name": "Example Buyer", "buyer.idScheme": "CRN", "buyer.countryCode": "SA" };
  const before = { buyerBefore: JSON.stringify(shown) };

  it("leaves a buyer nobody touched alone", () => {
    expect(buyerPatch(form({ ...shown, ...before }))).toBeUndefined();
  });

  it("goes back to the account's details when every field is cleared", () => {
    expect(buyerPatch(form({ "buyer.idScheme": "CRN", "buyer.countryCode": "SA", ...before }))).toBeNull();
  });

  it("carries what was entered, trimmed, with an id and an address only when given", () => {
    const patch = buyerPatch(form({ ...shown, "buyer.name": " Another ", "buyer.street": "Example Street", ...before }));
    expect(patch).toMatchObject({ name: "Another", id: undefined, address: { street: "Example Street", countryCode: "SA" } });
    expect(buyerPatch(form({ ...shown, "buyer.idValue": "1010000000", "buyer.idScheme": "", ...before }))).toMatchObject({
      id: { scheme: "OTH", value: "1010000000" },
      address: undefined,
    });
  });

  it("reads a supply day as noon in Riyadh, empty as none, and refuses a day that does not exist", () => {
    expect(supplyDay("2026-12-01")).toEqual(new Date("2026-12-01T09:00:00Z"));
    expect(supplyDay("")).toBeNull();
    for (const bad of ["2026-02-30", "01/12/2026", "soon"]) expect(supplyDay(bad)).toBeUndefined();
  });

  it("gives the same form the same credit note, and a different one another", () => {
    expect(creditSourceId("1", undefined, "r")).toBe(creditSourceId("1", undefined, "r"));
    expect(creditSourceId("1", undefined, "r")).toMatch(/^ui-1-[0-9a-f]{16}$/);
    expect(creditSourceId("2", undefined, "r")).not.toBe(creditSourceId("1", undefined, "r"));
    expect(creditSourceId("1", "5", "r")).not.toBe(creditSourceId("1", undefined, "r"));
    expect(creditSourceId("x/../", undefined, "r")).toMatch(/^ui-0-/);
  });
});

describe("the tax profile form", () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };
  const answered = { vatStatus: "REGISTERED", residency: "KSA" };

  it("reads only the columns the form edits, trimmed, and never an agreement", () => {
    const read = taxProfileFields(form({ ...answered, legalNameEn: " Example Co ", autoIssueSimplified: "on", verifiedAt: "now", thirdPartyAccepted: "on" }));
    expect(read).toMatchObject({ vatStatus: "REGISTERED", residency: "KSA", legalNameEn: "Example Co", cityAr: "", autoIssueSimplified: true });
    expect(read).not.toHaveProperty("verifiedAt");
    expect(read).not.toHaveProperty("thirdPartyAccepted");
  });

  it.each([{ residency: "KSA" }, { ...answered, vatStatus: "MAYBE" }, { ...answered, residency: "" }, { ...answered, notes: "", footerNote: "x".repeat(2001) }])(
    "refuses an answer that is not one of the choices or is far too long",
    (fields) => expect(taxProfileFields(form(fields))).toBeNull(),
  );
});
