import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import en from "../../../../../messages/en.json";
import ar from "../../../../../messages/ar.json";

const mocks = vi.hoisted(() => {
  class DocumentExpiryRequiredError extends Error {}
  class DocumentNotPendingError extends Error {}
  return { DocumentExpiryRequiredError, DocumentNotPendingError };
});
vi.mock("@/lib/auth", () => ({ getCurrentAdmin: async () => ({ userId: "admin" }) }));
vi.mock("@avenick/database", () => ({
  ...mocks,
  reviewDocument: async () => { throw new mocks.DocumentExpiryRequiredError("A trade licence cannot be approved without an expiry date."); },
}));

import { PUT } from "@/app/api/admin/compliance/[id]/approve/route";
import { documentRefusalMessage } from "../document-refusal";

async function refusal() {
  const res = await PUT(new NextRequest("http://localhost/x", { method: "PUT" }), { params: Promise.resolve({ id: "cabcdefghijklmnopqrstuvwx" }) });
  expect(res.status).toBe(422);
  return res.json();
}

describe("a refused licence approval", () => {
  it.each([["en", en], ["ar", ar]] as const)("is explained in the %s admin interface's language", async (locale, messages) => {
    const t = createTranslator({ locale, messages, namespace: "adminReview" });
    expect(documentRefusalMessage(await refusal(), t)).toBe(messages.adminReview.licenceExpiry.approvalRefused);
  });

  it("keeps the server's wording for other refusals, and says nothing was recorded when there is none", () => {
    const t = createTranslator({ locale: "en", messages: en, namespace: "adminReview" });
    expect(documentRefusalMessage({ error: "This item was already decided" }, t)).toBe("This item was already decided");
    expect(documentRefusalMessage(null, t)).toBe(en.adminReview.notice.notRecorded);
  });
});
