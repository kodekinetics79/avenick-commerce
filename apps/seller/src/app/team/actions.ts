"use server";

import { revalidatePath } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { checkRateLimit, RATE_LIMITS } from "@avenick/auth/rate-limit";
import {
  inviteSellerStaff,
  removeSellerStaff,
  restoreSellerStaff,
  revokeSellerStaffInvitation,
  SellerStaffError,
  updateSellerStaffPermissions,
} from "@avenick/database";
import { log } from "@avenick/observability";
import { requireSellerSession } from "@/lib/auth";
import { sendStaffInvitationEmail } from "@/lib/staff-invitation-email";

export type TeamActionResult = { ok: true } | { ok: false; error: string };
export type InviteActionResult =
  | { ok: true; token: string; email: string; emailed: boolean }
  | { ok: false; error: string };

const Id = z.string().min(1).max(64);
const Permissions = z.array(z.string().max(40)).min(1).max(40);
const Invite = z.object({
  email: z.string().trim().max(254).email(),
  title: z.string().trim().max(80),
  permissions: Permissions,
});

/**
 * Team management belongs to the owner. The page hides it from staff; this is
 * the check for a request posted without the page, and the service repeats it
 * inside its own transaction.
 */
async function withOwner<T>(
  run: (scope: { sellerId: string; actorId: string }) => Promise<T>,
): Promise<T | { ok: false; error: string }> {
  const { seller, userId } = await requireSellerSession();
  const t = await getTranslations("sellerTeam");
  if (userId !== seller.userId) return { ok: false, error: t("errors.NOT_OWNER") };
  try {
    return await run({ sellerId: seller.id, actorId: userId });
  } catch (error) {
    if (error instanceof SellerStaffError) return { ok: false, error: t(`errors.${error.code}`) };
    if (error instanceof z.ZodError) return { ok: false, error: t("errors.INVALID_INPUT") };
    log.error("seller team change failed", error, { scope: "team.actions", sellerId: seller.id });
    return { ok: false, error: t("errors.failed") };
  }
}

export async function inviteStaffAction(formData: FormData): Promise<InviteActionResult> {
  return withOwner(async (scope) => {
    const input = Invite.parse({
      email: String(formData.get("email") ?? ""),
      title: String(formData.get("title") ?? ""),
      permissions: formData.getAll("permissions").map(String),
    });
    if (!(await checkRateLimit(RATE_LIMITS.sellerStaffInvite, scope.actorId)).ok) {
      const t = await getTranslations("sellerTeam");
      return { ok: false as const, error: t("errors.rateLimited") };
    }
    const issued = await inviteSellerStaff({ ...scope, ...input });
    const locale = (await getLocale()) === "ar" ? "ar" : "en";
    const emailed = await sendStaffInvitationEmail({
      to: issued.email,
      token: issued.token,
      storeName: (locale === "ar" && issued.sellerNameAr) || issued.sellerNameEn,
      locale,
    });
    revalidatePath("/team");
    return { ok: true as const, token: issued.token, email: issued.email, emailed };
  });
}

async function change(run: (scope: { sellerId: string; actorId: string }) => Promise<unknown>): Promise<TeamActionResult> {
  return withOwner(async (scope) => {
    await run(scope);
    revalidatePath("/team");
    return { ok: true as const };
  });
}

export async function revokeInvitationAction(invitationId: string): Promise<TeamActionResult> {
  return change((scope) => revokeSellerStaffInvitation({ ...scope, invitationId: Id.parse(invitationId) }));
}

export async function updateStaffPermissionsAction(membershipId: string, permissions: string[]): Promise<TeamActionResult> {
  return change((scope) =>
    updateSellerStaffPermissions({ ...scope, membershipId: Id.parse(membershipId), permissions: Permissions.parse(permissions) }),
  );
}

export async function removeStaffAction(membershipId: string): Promise<TeamActionResult> {
  return change((scope) => removeSellerStaff({ ...scope, membershipId: Id.parse(membershipId) }));
}

export async function restoreStaffAction(membershipId: string): Promise<TeamActionResult> {
  return change((scope) => restoreSellerStaff({ ...scope, membershipId: Id.parse(membershipId) }));
}
