import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdminSession: vi.fn(),
  createSellerAccount: vi.fn(),
  isConflict: vi.fn(),
  mintPasswordResetToken: vi.fn(),
  invitationConfig: vi.fn(),
  sendInvitation: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.requireAdminSession }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@avenick/database", async (importOriginal) => {
  const original = await importOriginal<typeof import("@avenick/database")>();
  return {
    ...original,
    createSellerAccount: mocks.createSellerAccount,
    isSellerRegistrationConflictError: mocks.isConflict,
  };
});
vi.mock("@avenick/auth", () => ({ mintPasswordResetToken: mocks.mintPasswordResetToken }));
vi.mock("@/lib/seller-invitation", () => ({
  resolveSellerInvitationConfiguration: mocks.invitationConfig,
  sendSellerSetupInvitation: mocks.sendInvitation,
}));

import { createSellerInvitationAction } from "./actions";

function validForm() {
  const form = new FormData();
  form.set("businessNameEn", "Safe Supplies LLC");
  form.set("crNumber", "CR-10001");
  form.set("vatNumber", "VAT-22001");
  form.set("type", "DISTRIBUTOR");
  form.set("country", "AE");
  form.set("city", "Dubai");
  form.set("ownerFirstName", "Amina");
  form.set("ownerLastName", "Saleh");
  form.set("ownerEmail", "Owner@Example.test");
  form.set("language", "EN");
  return form;
}

describe("admin seller invitation action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdminSession.mockResolvedValue({ userId: "admin-1", role: "ADMIN" });
    mocks.invitationConfig.mockReturnValue({
      apiKey: "provider-key",
      from: "Avenick <noreply@example.test>",
      customerOrigin: "https://customer.example.test",
      sellerOrigin: "https://seller.example.test",
    });
    mocks.mintPasswordResetToken.mockReturnValue("signed.token");
    mocks.sendInvitation.mockResolvedValue({ providerMessageId: "mail-1" });
    mocks.createSellerAccount.mockImplementation(async (input, actorId, options) => {
      const delivery = await options.deliverInvitation({
        userId: "owner-1",
        sellerId: "seller-1",
        ownerEmail: input.email,
        passwordHash: input.passwordHash,
      });
      return { userId: "owner-1", sellerId: "seller-1", status: "PENDING_REVIEW", delivery };
    });
  });

  it("creates only a pending null-password shell and sends a single-use setup link", async () => {
    const form = validForm();
    // Neither field belongs to the schema. A crafted server-action request may
    // send them, but it cannot turn onboarding into direct activation or make
    // an administrator choose a reusable credential for the owner.
    form.set("status", "ACTIVE");
    form.set("password", "AdminChosenPassword123!");
    form.set("type", "IMPORTER");
    const result = await createSellerInvitationAction(form);

    expect(result).toEqual({
      ok: true,
      businessName: "Safe Supplies LLC",
      ownerEmail: "owner@example.test",
    });
    expect(mocks.createSellerAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "owner@example.test",
        type: "IMPORTER",
        passwordHash: null,
        status: "PENDING_REVIEW",
      }),
      "admin-1",
      expect.objectContaining({ deliverInvitation: expect.any(Function) }),
    );
    expect(mocks.mintPasswordResetToken).toHaveBeenCalledWith({
      uid: "owner-1",
      passwordHash: null,
    });
    expect(mocks.sendInvitation).toHaveBeenCalledWith(expect.objectContaining({
      to: "owner@example.test",
      setupUrl: "https://customer.example.test/auth/reset-password?token=signed.token",
    }));
    expect(result).not.toHaveProperty("inviteUrl");
    expect(result).not.toHaveProperty("password");
  });

  it("rejects a seller type that is not in the Prisma enum", async () => {
    const form = validForm();
    form.set("type", "WHOLESALER");

    const result = await createSellerInvitationAction(form);
    expect(result.ok).toBe(false);
    expect(result.fieldErrors?.type).toBeTruthy();
    expect(mocks.createSellerAccount).not.toHaveBeenCalled();
  });

  it("returns Arabic validation copy when the admin locale is Arabic", async () => {
    const form = validForm();
    form.set("adminLocale", "ar");
    form.delete("businessNameEn");

    const result = await createSellerInvitationAction(form);
    expect(result.error).toBe("تحقق من الحقول المحددة.");
    expect(result.fieldErrors?.businessNameEn).toMatch(/اسم النشاط/);
  });

  it("checks the current admin session before configuration or persistence", async () => {
    mocks.requireAdminSession.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(createSellerInvitationAction(validForm())).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.invitationConfig).not.toHaveBeenCalled();
    expect(mocks.createSellerAccount).not.toHaveBeenCalled();
  });

  it("fails closed before persistence when mail or origin configuration is unavailable", async () => {
    mocks.invitationConfig.mockReturnValue(null);

    const result = await createSellerInvitationAction(validForm());
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/email delivery.*not configured/i);
    expect(mocks.createSellerAccount).not.toHaveBeenCalled();
  });

  it("reports provider refusal as a rollback instead of claiming an invitation was sent", async () => {
    mocks.sendInvitation.mockRejectedValue(new Error("provider refused"));

    const result = await createSellerInvitationAction(validForm());
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/no seller account was saved/i);
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("maps a duplicate owner email to the field without exposing a password path", async () => {
    const conflict = Object.assign(new Error("conflict"), { field: "email" });
    mocks.createSellerAccount.mockRejectedValue(conflict);
    mocks.isConflict.mockReturnValue(true);

    const result = await createSellerInvitationAction(validForm());
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { ownerEmail: expect.stringMatching(/already exists/i) },
    });
  });
});
