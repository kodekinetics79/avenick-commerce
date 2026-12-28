// @vitest-environment jsdom
import * as React from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Money } from "../money";

afterEach(cleanup);
it("shows the four-decimal negotiated unit price the buyer is awarding", () => {
  const { container } = render(<Money amount={16.9876} currency="AED" unitPrice />);
  expect(container.textContent).toContain("16.9876");
});
it.each([[31.17, "AED", "31.17"], [31.17, "KWD", "31.170"]] as const)("preserves currency precision for totals in %s %s", (amount, currency, expected) => {
  const { container } = render(<Money amount={amount} currency={currency} />);
  expect(container.textContent).toContain(expected);
});
