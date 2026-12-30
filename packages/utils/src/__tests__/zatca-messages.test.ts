import { describe, expect, it } from "vitest";
import en from "../zatca-messages/en.json";
import ar from "../zatca-messages/ar.json";
import { withZatcaMessages } from "../zatca-messages";

const keys = (node: object, path = ""): string[] =>
  Object.entries(node).flatMap(([key, value]) =>
    typeof value === "string" ? [`${path}${key}`] : keys(value as object, `${path}${key}.`),
  );

describe("the invoicing messages both portals share", () => {
  it("say the same things in English and Arabic, with no empty string", () => {
    expect(keys(ar)).toEqual(keys(en));
    for (const locale of [en, ar]) {
      const values = JSON.stringify(locale);
      expect(values).not.toContain('""');
    }
    expect(Object.keys(en)).toEqual(expect.arrayContaining(["errors", "profile", "unit", "invoice", "fields", "rules", "service"]));
  });

  it("keep a portal's own words over the shared ones, section by section", () => {
    const merged = withZatcaMessages({ profile: { title: "Own title" }, setup: { title: "Own setup" } }, "en") as never as Record<
      string,
      Record<string, string>
    >;
    expect(merged.profile!.title).toBe("Own title");
    expect(merged.profile!.vatNumber).toBe(en.profile.vatNumber);
    expect(merged.setup!.title).toBe("Own setup");
    expect(merged.service).toEqual(en.service);
  });

  it("serves Arabic for ar and English for anything else", () => {
    expect((withZatcaMessages({}, "ar") as typeof en).invoice.issue).toBe(ar.invoice.issue);
    expect((withZatcaMessages({}, "fr") as typeof en).invoice.issue).toBe(en.invoice.issue);
  });
});
