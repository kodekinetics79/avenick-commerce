import { expect, it } from "vitest";
import { summarizeCartCommercial } from "../cart-commercial";
const line = { unitPrice: 100, qty: 1, currency: "AED", vatRate: 5 };
it("refuses a mixed basket containing a line with no currency instead of adopting its neighbours currency", () => {
  expect(summarizeCartCommercial([line, { ...line, currency: "" }]).valid).toBe(false);
});
it("refuses a negative stored price instead of displaying a negative payable total", () => {
  expect(summarizeCartCommercial([{ ...line, unitPrice: -100 }]).valid).toBe(false);
});
