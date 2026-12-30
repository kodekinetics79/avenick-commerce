"use server";

import { revalidatePath } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";
import { RATE_LIMITS, checkRateLimit } from "@avenick/auth/rate-limit";
import { SellerStaffError, inviteSellerStaff, removeSellerStaff } from "@avenick/database";
import { log } from "@avenick/observability";
import { requireSellerSession } from "@/lib/auth";
import { resolveStaffInvitationConfiguration, sendStaffInvitation } from "@/lib/staff-invitation";

export type StaffActionState = { ok?: boolean; message?: string; error?: string };

/** The seller always comes from the session, never from the form. */
async function ownerContext() {
  const context = await requireSellerSession();
  return context.userRole === "SELLER_OWNER" ? context : null;
}

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

export async function inviteStaffAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const context = await ownerContext();
  const t = await getTranslations("sellerRelations");
  if (!context) return { error: t("team.errors.NOT_AUTHORIZED") };
  // Checked first, so an unconfigured deployment does not leave behind an
  // account nobody can ever open.
  const configuration = resolveStaffInvitationConfiguration();
  if (!configuration) return { error: t("team.errors.emailUnavailable") };
  const limit = await checkRateLimit(RATE_LIMITS.sellerStaffInvite, context.seller.id);
  if (!limit.ok) return { error: t("team.errors.rateLimited") };

  let invitation;
  try {
    invitation = await inviteSellerStaff({
      sellerId: context.seller.id,
      actorId: context.userId,
      email: field(formData, "email"),
      firstName: field(formData, "firstName"),
      lastName: field(formData, "lastName"),
      title: field(formData, "title"),
      permissions: formData.getAll("permissions").map(String),
    });
  } catch (error) {
    if (error instanceof SellerStaffError) return { error: t(`team.errors.${error.code}`) };
    log.error("seller staff invite failed", error, { path: "/team" });
    return { error: t("team.errors.failed") };
  }
  revalidatePath("/team");
  if (!invitation.needsInvitation) return { ok: true, message: t("team.restored") };

  const locale = (await getLocale()) === "ar" ? "ar" : "en";
  try {
    await sendStaffInvitation({
      configuration,
      userId: invitation.userId,
      to: invitation.email,
      firstName: invitation.firstName,
      businessName: (locale === "ar" ? invitation.sellerNameAr : null) || invitation.sellerNameEn,
      locale,
    });
  } catch (error) {
    log.error("seller staff invitation not sent", error, { path: "/team", userId: invitation.userId });
    return { error: t("team.errors.notSent") };
  }
  return { ok: true, message: t("team.invited", { email: invitation.email }) };
}

export async function removeStaffAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const context = await ownerContext();
  const t = await getTranslations("sellerRelations");
  if (!context) return { error: t("team.errors.NOT_AUTHORIZED") };
  try {
    await removeSellerStaff({ sellerId: context.seller.id, actorId: context.userId, membershipId: field(formData, "membershipId") });
  } catch (error) {
    if (error instanceof SellerStaffError) return { error: t(`team.errors.${error.code}`) };
    log.error("seller staff removal failed", error, { path: "/team" });
    return { error: t("team.errors.failed") };
  }
  revalidatePath("/team");
  return { ok: true, message: t("team.removed") };
}
