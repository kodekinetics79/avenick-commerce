/**
 * The small, public-safe representation the storefront needs to describe a
 * signed-in buyer's company access. It is deliberately derived from durable
 * records, never from a session role: a JWT can outlive an approval, suspension
 * or membership revocation.
 */
export const ACCOUNT_WORKSPACE_STATES = [
  "active",
  "pending",
  "info_requested",
  "rejected_or_suspended",
  "no_company",
] as const;

export type AccountWorkspaceState = (typeof ACCOUNT_WORKSPACE_STATES)[number];

export type WorkspaceCompany = {
  id: string;
  nameEn: string;
  nameAr: string | null;
};

export type AccountWorkspaceProjection = {
  state: AccountWorkspaceState;
  company: WorkspaceCompany | null;
};

type CompanyRecord = WorkspaceCompany & {
  status: "PENDING_VERIFICATION" | "ACTIVE" | "SUSPENDED" | "REJECTED" | "INFO_REQUESTED";
  deletedAt: Date | null;
};

type MembershipRecord = {
  role: string;
  isActive: boolean;
  company: CompanyRecord;
};

type JoinRequestRecord = {
  status: "PENDING_EMAIL_VERIFICATION" | "PENDING_ADMIN_APPROVAL" | "APPROVED" | "REJECTED";
  company: CompanyRecord;
};

export type AccountWorkspaceStateInput = {
  user: {
    role: string;
    status: string;
    deletedAt: Date | null;
  };
  membership: MembershipRecord | null;
  joinRequest: JoinRequestRecord | null;
};

function companyProjection(company: CompanyRecord): WorkspaceCompany {
  return { id: company.id, nameEn: company.nameEn, nameAr: company.nameAr };
}

function projected(
  state: AccountWorkspaceState,
  company: CompanyRecord | null,
): AccountWorkspaceProjection {
  return { state, company: company ? companyProjection(company) : null };
}

/**
 * Projects account state without granting authority. `active` means the
 * membership has every condition used by server-side B2B authorization; all
 * other states are informational and must not unlock company routes or carts.
 */
export function projectAccountWorkspaceState({
  user,
  membership,
  joinRequest,
}: AccountWorkspaceStateInput): AccountWorkspaceProjection {
  if (user.deletedAt || user.status === "SUSPENDED" || user.status === "BANNED") {
    return projected("rejected_or_suspended", membership?.company ?? joinRequest?.company ?? null);
  }

  if (membership) {
    const { company } = membership;
    if (
      company.deletedAt ||
      company.status === "SUSPENDED" ||
      company.status === "REJECTED" ||
      !membership.isActive
    ) {
      return projected("rejected_or_suspended", company);
    }
    if (company.status === "INFO_REQUESTED") return projected("info_requested", company);
    if (company.status === "PENDING_VERIFICATION" || user.status !== "ACTIVE") {
      return projected("pending", company);
    }

    const companyRoles = new Set(["COMPANY_ADMIN", "COMPANY_BUYER", "COMPANY_APPROVER"]);
    const buyerIdentityRoles = new Set([
      "CONSUMER",
      "COMPANY_ADMIN",
      "COMPANY_BUYER",
      "COMPANY_APPROVER",
    ]);
    if (
      company.status === "ACTIVE" &&
      companyRoles.has(membership.role) &&
      buyerIdentityRoles.has(user.role)
    ) {
      return projected("active", company);
    }

    return projected("rejected_or_suspended", company);
  }

  if (joinRequest) {
    if (
      joinRequest.company.deletedAt ||
      joinRequest.company.status === "SUSPENDED" ||
      joinRequest.company.status === "REJECTED" ||
      joinRequest.status === "REJECTED"
    ) {
      return projected("rejected_or_suspended", joinRequest.company);
    }
    if (joinRequest.company.status === "INFO_REQUESTED")
      return projected("info_requested", joinRequest.company);
    // APPROVED without a membership is an inconsistent transition. Present a
    // safe waiting state while the server-side admission record is repaired;
    // never claim an active workspace from the request row alone.
    return projected("pending", joinRequest.company);
  }

  return projected("no_company", null);
}

export function isAccountWorkspaceProjection(value: unknown): value is AccountWorkspaceProjection {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { state?: unknown; company?: unknown };
  if (!ACCOUNT_WORKSPACE_STATES.includes(candidate.state as AccountWorkspaceState)) return false;
  if (candidate.company === null) return true;
  if (!candidate.company || typeof candidate.company !== "object") return false;
  const company = candidate.company as Record<string, unknown>;
  return (
    typeof company.id === "string" &&
    typeof company.nameEn === "string" &&
    (typeof company.nameAr === "string" || company.nameAr === null)
  );
}
