import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@avenick/database";
import { integrationDbEnabled, integrationSuite } from "@avenick/database/testing";

const actor = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/auth", () => ({ requireAdminSession: vi.fn(async () => ({ userId: actor.id })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@avenick/utils/portal-config", () => ({
  portalOrigin: () => "http://localhost:13100",
}));

import { createCompanyAction } from "../actions";

const run = integrationSuite();
const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const companyIds: string[] = [];
const userIds: string[] = [];

function form(email: string, suffix: string) {
  const data = new FormData();
  data.set("companyName", `Admin Onboard ${suffix}`);
  data.set("ownerFirstName", "Amina");
  data.set("ownerLastName", "Owner");
  data.set("ownerEmail", email);
  data.set("country", "AE");
  data.set("city", "Dubai");
  data.set("crNumber", `ADMIN-ONBOARD-${suffix}`);
  return data;
}

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  const admin = await db.user.create({
    data: {
      email: `admin-onboard-actor-${stamp}@example.test`,
      firstName: "Platform",
      lastName: "Admin",
      role: "ADMIN",
      status: "ACTIVE",
    },
  });
  actor.id = admin.id;
  userIds.push(admin.id);
});

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.auditLog.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.companyMember.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.company.deleteMany({ where: { id: { in: companyIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

run("admin company onboarding identity separation", () => {
  it("keeps a newly invited owner's personal identity as CONSUMER", async () => {
    process.env.AUTH_SECRET = "admin-company-test-secret-that-is-long-enough";
    const email = `admin-new-owner-${stamp}@example.test`;
    const result = await createCompanyAction(form(email, `NEW-${stamp}`));
    expect(result.ok).toBe(true);
    expect(result.inviteUrl).toContain("/auth/accept-invite?token=");

    const owner = await db.user.findUniqueOrThrow({
      where: { email },
      include: { companyMember: true },
    });
    userIds.push(owner.id);
    companyIds.push(owner.companyMember!.companyId);
    expect(owner.role).toBe("CONSUMER");
    expect(owner.companyMember?.role).toBe("COMPANY_ADMIN");
  });

  it("attaches an eligible existing personal account without creating another login", async () => {
    const email = `admin-existing-owner-${stamp}@example.test`;
    const existing = await db.user.create({
      data: {
        email,
        firstName: "Existing",
        lastName: "Person",
        role: "CONSUMER",
        status: "ACTIVE",
      },
    });
    userIds.push(existing.id);

    const result = await createCompanyAction(form(email, `EXISTING-${stamp}`));
    expect(result.ok).toBe(true);
    expect(result.inviteUrl).toBe("http://localhost:13100/b2b/company/complete");

    const owner = await db.user.findUniqueOrThrow({
      where: { email },
      include: { companyMember: true },
    });
    companyIds.push(owner.companyMember!.companyId);
    expect(owner.id).toBe(existing.id);
    expect(owner.role).toBe("CONSUMER");
    expect(owner.companyMember?.role).toBe("COMPANY_ADMIN");
    expect(await db.user.count({ where: { email } })).toBe(1);
  });
});
