import React from "react";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";

const authMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth-instance", () => ({ auth: authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key, getLocale: async () => "en" }));

import { updateSellerProfileAction } from "../../settings/actions";
import { missingProfileFieldKeys } from "../readiness";

const run = integrationSuite();
const stamp = `profile-complete-${Date.now()}`;

run("onboarding profile step", () => {
  beforeAll(() => vi.stubGlobal("React", React));
  afterAll(() => vi.unstubAllGlobals());

  it("is complete once every field the seller portal offers is filled", async () => {
    const user = await db.user.create({ data: { email: `${stamp}@example.test`, firstName: "Logo", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" } });
    const seller = await db.sellerProfile.create({ data: { userId: user.id, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE" } });
    authMock.mockResolvedValue({ user: { id: user.id } });
    const form = new FormData();
    for (const [k, v] of Object.entries({ businessNameEn: stamp, businessNameAr: "مورد", description: "Industrial supplier", descriptionAr: "مورد صناعي", city: "Riyadh" })) form.set(k, v);
    const result = await updateSellerProfileAction({} as never, form);
    const row = await db.sellerProfile.findUniqueOrThrow({ where: { id: seller.id } });
    expect(row.description).toBe("Industrial supplier"); // the write path worked
    expect({ result, missing: missingProfileFieldKeys(row) }).toMatchObject({ missing: [] });
  });
});
