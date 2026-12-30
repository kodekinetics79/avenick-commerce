import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SELLER_STAFF_PERMISSIONS, listSellerStaff } from "@avenick/database";
import { PageHeader, StatusPill, Surface } from "@avenick/ui";
import { SellerLayout } from "@/components/layout/seller-layout";
import { requireSellerSession } from "@/lib/auth";
import { InviteStaffForm, RemoveStaffButton, StaffRemovalNotice } from "./team-forms";

export async function generateMetadata() {
  const t = await getTranslations("sellerRelations");
  return { title: t("team.metaTitle") };
}

export default async function TeamPage() {
  const { seller, membership, userId, userRole } = await requireSellerSession();
  // Owner only: staff never manage staff, whatever permissions they hold.
  if (userRole !== "SELLER_OWNER") redirect("/forbidden");
  const t = await getTranslations("sellerRelations");
  const staff = await listSellerStaff({ sellerId: seller.id, actorId: userId });

  return (
    <SellerLayout sellerName={seller.businessNameEn} tier={seller.tier} permissions={membership.permissions}>
      <div className="mx-auto w-full max-w-4xl space-y-6 sm:space-y-8">
        <PageHeader eyebrow={t("team.eyebrow")} title={t("team.title")} description={t("team.description")} />

        <Surface as="section" rung={2} className="p-4 sm:p-6">
          <h2 className="u-h3 text-ink-1">{t("team.membersTitle")}</h2>
          <StaffRemovalNotice>
            {staff.length === 0 ? (
              <p className="u-ui mt-3 text-ink-2">{t("team.empty")}</p>
            ) : (
              <ul className="mt-3 divide-y divide-hairline">
                {staff.map((member) => (
                  <li key={member.membershipId} className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="u-ui break-words font-medium text-ink-1">
                        {member.name}
                        {member.title ? ` · ${member.title}` : ""}
                      </p>
                      <p className="u-meta break-all text-ink-3" dir="ltr">{member.email}</p>
                      <p className="u-meta mt-1 text-ink-2">
                        {member.permissions.map((permission) => t(`team.permission.${permission}`)).join(" · ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusPill tone={member.state === "ACTIVE" ? "success" : member.state === "INVITED" ? "warning" : "neutral"}>
                        {t(`team.state.${member.state}`)}
                      </StatusPill>
                      {member.state !== "REMOVED" && <RemoveStaffButton membershipId={member.membershipId} name={member.name} />}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </StaffRemovalNotice>
        </Surface>

        <Surface as="section" rung={2} className="p-4 sm:p-6">
          <h2 className="u-h3 text-ink-1">{t("team.inviteTitle")}</h2>
          <p className="u-meta mb-4 mt-1 text-ink-3">{t("team.inviteHint")}</p>
          <InviteStaffForm permissions={[...SELLER_STAFF_PERMISSIONS]} />
        </Surface>
      </div>
    </SellerLayout>
  );
}
