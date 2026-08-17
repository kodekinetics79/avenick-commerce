import { auth } from "@/lib/auth-instance";
import { db } from "@avenick/database";
import { b2bAccessDenial } from "@/lib/b2b-access";

export const B2B_APPROVER_ROLES = ["COMPANY_ADMIN", "COMPANY_APPROVER"];

export async function resolveServerB2BAccess() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, reason: "UNAUTHENTICATED" } as const;

  const member = await db.companyMember.findUnique({
    where: { userId },
    include: { company: true, user: { select: { status: true, deletedAt: true } } },
  });
  if (!member) return { ok: false, reason: "NO_MEMBERSHIP" } as const;
  const denial = b2bAccessDenial({
    memberActive: member.isActive,
    userStatus: member.user.status,
    userDeleted: Boolean(member.user.deletedAt),
    companyStatus: member.company.status,
    companyDeleted: Boolean(member.company.deletedAt),
  });
  if (denial) return { ok: false, reason: denial } as const;

  return {
    ok: true,
    context: { userId, member, company: member.company, companyId: member.companyId },
  } as const;
}

export async function getServerB2BContext() {
  const access = await resolveServerB2BAccess();
  return access.ok ? access.context : null;
}
