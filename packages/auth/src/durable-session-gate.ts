import { isSessionRevoked, sessionIssuedAtSeconds } from "./session-revocation";

export type DurableSessionAccount = {
  role: string;
  status: string;
  deletedAt: Date | string | null;
  sessionsValidAfter: Date | string | null;
};

type SessionIdentity = { user?: { id?: string | null } | null; authAt?: unknown };

/**
 * Admit a session only against its live account row. Callers resolve the row
 * by session.user.id and retain their organization and capability checks.
 * Roles, when supplied, narrow the durable role, never a stale JWT role.
 * A null cutoff preserves legacy sessions that predate the authAt claim.
 */
export function requireDurableSessionGate(
  session: SessionIdentity | null | undefined,
  account: DurableSessionAccount | null,
  roles?: readonly string[],
): boolean {
  return Boolean(
    session?.user?.id &&
    account &&
    account.status === "ACTIVE" &&
    !account.deletedAt &&
    (!roles || roles.includes(account.role)) &&
    !isSessionRevoked(sessionIssuedAtSeconds(session), account.sessionsValidAfter),
  );
}
