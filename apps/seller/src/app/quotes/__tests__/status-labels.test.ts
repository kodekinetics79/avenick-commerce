import { describe, expect, it } from "vitest";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";

describe("seller quote status labels", () => {
  it.each([
    ["en", en, { SUPERSEDED: "Replaced", WITHDRAWN: "Withdrawn" }],
    ["ar", ar, { SUPERSEDED: "مستبدل", WITHDRAWN: "مسحوب" }],
  ] as const)("every status rendered by /quotes resolves in %s", (_locale, messages, expected) => {
    const statuses = [
      "DRAFT",
      "SUBMITTED",
      "SUPERSEDED",
      "ACCEPTED",
      "REJECTED",
      "WITHDRAWN",
      "EXPIRED",
    ] as const;
    const labels = messages.sellerRelations.quoteStatus as Record<string, string>;
    expect(statuses.every((status) => typeof labels[status] === "string" && labels[status].length > 0)).toBe(true);
    expect(labels).toMatchObject(expected);
  });
});
