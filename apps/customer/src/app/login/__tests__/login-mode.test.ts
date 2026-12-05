import { describe, expect, it } from "vitest";
import { destinationForLoginMode, loginModeForReturnTo } from "../login-mode";

describe("login destination modes", () => {
  it("classifies B2B paths without being confused by queries or fragments", () => {
    expect(loginModeForReturnTo("/b2b")).toBe("company");
    expect(loginModeForReturnTo("/b2b?source=invite")).toBe("company");
    expect(loginModeForReturnTo("/b2b#queue")).toBe("company");
    expect(loginModeForReturnTo("/b2b/rfq/new?supplier=s1&product=p1")).toBe("company");
    expect(loginModeForReturnTo("/checkout")).toBe("individual");
  });

  it("preserves an exact RFQ deep link after switching away and back", () => {
    const initialReturnTo = "/b2b/rfq/new?supplier=s1&product=p1#lines";
    expect(
      destinationForLoginMode({
        initialMode: "company",
        selectedMode: "individual",
        initialReturnTo,
      }),
    ).toBe("/account/orders");
    expect(
      destinationForLoginMode({
        initialMode: "company",
        selectedMode: "company",
        initialReturnTo,
      }),
    ).toBe(initialReturnTo);
  });

  it("preserves an exact checkout link after switching away and back", () => {
    const initialReturnTo = "/checkout?step=delivery#address";
    expect(
      destinationForLoginMode({
        initialMode: "individual",
        selectedMode: "company",
        initialReturnTo,
      }),
    ).toBe("/b2b");
    expect(
      destinationForLoginMode({
        initialMode: "individual",
        selectedMode: "individual",
        initialReturnTo,
      }),
    ).toBe(initialReturnTo);
  });
});
