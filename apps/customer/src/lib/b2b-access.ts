export type B2BAccessDenial = "MEMBER_INACTIVE" | "USER_INACTIVE" | "COMPANY_SUSPENDED" | "COMPANY_DELETED";

export interface B2BAccessSnapshot {
  memberActive: boolean;
  userStatus: string;
  userDeleted: boolean;
  companyStatus: string;
  companyDeleted: boolean;
}

export function b2bAccessDenial(snapshot: B2BAccessSnapshot): B2BAccessDenial | undefined {
  if (!snapshot.memberActive) return "MEMBER_INACTIVE";
  if (snapshot.userStatus !== "ACTIVE" || snapshot.userDeleted) return "USER_INACTIVE";
  if (snapshot.companyDeleted) return "COMPANY_DELETED";
  if (snapshot.companyStatus === "SUSPENDED") return "COMPANY_SUSPENDED";
  return undefined;
}

export function b2bAccessHttpStatus(reason: string): 401 | 403 | 404 {
  if (reason === "UNAUTHENTICATED") return 401;
  if (reason === "NO_MEMBERSHIP") return 404;
  return 403;
}

export function b2bDashboardCapabilities(role: string) {
  const canApprove = role === "COMPANY_ADMIN" || role === "COMPANY_APPROVER";
  return { canApprove, canViewCompanyFinancials: canApprove };
}
