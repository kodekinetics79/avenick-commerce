import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
import en from "../../../messages/en.json";
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator({ locale: "en", messages: en, namespace: "sellerShell.onboarding" }) }));
import { OnboardingChecklist } from "../onboarding-checklist";

const run = integrationSuite();
const stamp = `task5-checklist-${Date.now()}`;
let ownerId = "", sellerId = "";
run("dashboard checklist PostgreSQL document projection", () => {
  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `${stamp}@example.test`, firstName: "Checklist", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" } });
    ownerId = user.id;
    const seller = await db.sellerProfile.create({ data: { userId: ownerId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
    sellerId = seller.id;
  });
  beforeEach(() => vi.stubGlobal("React", React));
  afterEach(async () => { vi.unstubAllGlobals(); await db.sellerDocument.deleteMany({ where: { sellerId } }); });
  afterAll(async () => {
    await db.sellerProfile.deleteMany({ where: { id: sellerId } });
    await db.user.deleteMany({ where: { id: ownerId } });
  });
  async function document(type: "COMMERCIAL_REGISTRATION" | "TRADE_LICENSE", reviewedBy: string | null, reviewedAt: Date | null, uploadedAt = new Date("2026-01-01"), expiryDate: Date | null = null) {
    return db.sellerDocument.create({ data: { sellerId, type, status: "APPROVED", fileName: "evidence.pdf", fileUrl: `sellers/${sellerId}/evidence.pdf`, reviewedBy, reviewedAt, uploadedAt, expiryDate } });
  }
  async function render() {
    const seller = await db.sellerProfile.findUniqueOrThrow({ where: { id: sellerId } });
    return renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{await OnboardingChecklist({ seller, permissions: ["*"] })}</NextIntlClientProvider>);
  }
  it("does not count either required document when APPROVED has no reviewer", async () => {
    await document("COMMERCIAL_REGISTRATION", null, new Date());
    await document("TRADE_LICENSE", null, new Date());
    expect((await render()).includes("0 of 2 required documents approved.")).toBe(true);
  });
  it("does not count a reviewer without a recorded review time", async () => {
    await document("COMMERCIAL_REGISTRATION", "admin-reviewer", null);
    await document("TRADE_LICENSE", "admin-reviewer", null);
    expect((await render()).includes("0 of 2 required documents approved.")).toBe(true);
  });
  it("selects older reviewed evidence ahead of newer unreviewed renewals and excludes expired evidence", async () => {
    await document("COMMERCIAL_REGISTRATION", "admin-reviewer", new Date("2026-01-01"));
    await document("COMMERCIAL_REGISTRATION", null, null, new Date("2026-02-01"));
    await document("TRADE_LICENSE", "admin-reviewer", new Date("2026-01-01"), new Date("2026-01-01"), new Date(0));
    await document("TRADE_LICENSE", null, null, new Date("2026-02-01"));
    expect((await render()).includes("1 of 2 required documents approved.")).toBe(true);
  });
  it("does not count an approved trade licence that has no expiry date", async () => {
    await document("COMMERCIAL_REGISTRATION", "admin-reviewer", new Date());
    await document("TRADE_LICENSE", "admin-reviewer", new Date());
    expect((await render()).includes("1 of 2 required documents approved.")).toBe(true);
  });
  it("counts fully reviewed in-date documents selected through the real source query", async () => {
    await document("COMMERCIAL_REGISTRATION", "admin-reviewer", new Date());
    await document("TRADE_LICENSE", "admin-reviewer", new Date(), new Date("2026-01-01"), new Date("2099-01-01"));
    expect((await render()).includes("2 of 2 required documents approved.")).toBe(true);
  });
});
