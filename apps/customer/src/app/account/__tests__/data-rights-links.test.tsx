import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DataRightsLinks } from "../data-rights-links";

vi.stubGlobal("React", React);

describe("account data-rights links", () => {
  it.each(["en", "ar"] as const)("links to the export and to support, in %s", (locale) => {
    const html = renderToStaticMarkup(<DataRightsLinks locale={locale} />);
    expect(html).toContain('href="/api/account/data-export"');
    expect(html).toContain('href="/support"');
    if (locale === "ar") expect(html).toMatch(/[؀-ۿ]/);
    else expect(html).toContain("Download my data");
  });

  it("says an administrator deletes the account and promises no timeframe", () => {
    const html = renderToStaticMarkup(<DataRightsLinks locale="en" />);
    expect(html).toContain("administrator");
    expect(html).not.toMatch(/\d+\s*(day|hour|week|month)|within/i);
  });
});
