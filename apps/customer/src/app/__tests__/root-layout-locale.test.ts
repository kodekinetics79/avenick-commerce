import * as React from "react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

// This config compiles JSX to React.createElement; the layout, built by Next, imports no React.
vi.stubGlobal("React", React);

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: '"><x>' }) }),
}));
// What i18n/request.ts resolves for any cookie that is not "ar".
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getMessages: async () => ({}),
  getTranslations: async () => (key: string) => key,
}));

// Reads the session and the database, neither of which this test is about.
vi.mock("@/components/legal/terms-update-prompt", () => ({ TermsUpdatePrompt: () => null }));

import RootLayout from "../layout";

describe("root layout locale", () => {
  it("never writes the raw locale cookie into the document", async () => {
    const html = (await RootLayout({ children: null })) as ReactElement<{ lang: string; dir: string }>;

    expect(html.props.lang).toBe("en");
    expect(html.props.dir).toBe("ltr");
  });
});
