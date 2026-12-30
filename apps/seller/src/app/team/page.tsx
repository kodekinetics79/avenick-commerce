import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { UserPlus, Users, Mail } from "lucide-react";
import { listSellerTeam, SELLER_STAFF_PERMISSION_REQUIRES } from "@avenick/database";
import { PageHeader, SectionHeader, Surface } from "@avenick/ui";
import { SellerLayout } from "@/components/layout/seller-layout";
import { requireSellerSession } from "@/lib/auth";
import { formatCalendarDate } from "@/lib/localized-date";
import { InvitationList, InviteForm, MemberList } from "./team-manager";

export async function generateMetadata() {
  const t = await getTranslations("sellerTeam");
  return { title: t("metaTitle") };
}

/** Owner only: staff never see who else has access, and cannot change it. */
export default async function TeamPage() {
  const { seller, membership, userId } = await requireSellerSession();
  if (userId !== seller.userId) redirect("/forbidden");
  const t = await getTranslations("sellerTeam");
  const locale = await getLocale();
  const { members, invitations } = await listSellerTeam({ sellerId: seller.id, actorId: userId });
  const requires: Record<string, string> = { ...SELLER_STAFF_PERMISSION_REQUIRES };

  return (
    <SellerLayout sellerName={seller.businessNameEn} tier={seller.tier} permissions={membership.permissions}>
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("description")} />

        <Surface as="section" rung={2} className="p-4 sm:p-6">
          <SectionHeader icon={UserPlus} title={t("invite.title")} description={t("invite.description")} />
          <InviteForm requires={requires} />
        </Surface>

        <Surface as="section" rung={2} className="p-4 sm:p-6">
          <SectionHeader icon={Mail} title={t("pending.title")} />
          <InvitationList
            invitations={invitations.map((invitation) => ({
              id: invitation.id,
              email: invitation.email,
              expires: t("pending.expires", { date: formatCalendarDate(invitation.expiresAt, locale) }),
            }))}
          />
        </Surface>

        <Surface as="section" rung={2} className="p-4 sm:p-6">
          <SectionHeader icon={Users} title={t("members.title")} />
          <MemberList members={members} requires={requires} />
        </Surface>
      </div>
    </SellerLayout>
  );
}
