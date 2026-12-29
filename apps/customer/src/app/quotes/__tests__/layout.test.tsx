// @vitest-environment jsdom
import * as React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// This config compiles JSX to React.createElement; the layout, built by Next, imports no React.
vi.stubGlobal("React", React);

vi.mock("@/components/layout/main-layout", () => ({
  MainLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="main-layout">{children}</div>
  ),
}));

import QuotesLayout from "../layout";

describe("personal quote routes", () => {
  it("sit inside the storefront layout, which carries the header and footer", () => {
    render(
      <QuotesLayout>
        <p>quote content</p>
      </QuotesLayout>,
    );

    expect(screen.getByTestId("main-layout").textContent).toContain("quote content");
  });

  it.each(["page.tsx", "[id]/page.tsx", "new/personal-rfq-form.tsx"])(
    "%s leaves the main landmark to the layout",
    (file) => {
      expect(readFileSync(resolve(__dirname, "..", file), "utf8")).not.toMatch(/<main\b/);
    },
  );
});
