import { requireDurableSessionGate } from "@avenick/auth/durable-session-gate";
import { findCompanyDocumentAccount } from "@avenick/database";
import { auth } from "@/lib/auth-instance";

/**
 * The signed-in user as administrator of the company whose documents they may
 * manage, or null. Not getB2BContext: that admits only ACTIVE companies, and
 * these documents are how a company becomes active.
 */
export async function getCompanyDocumentAccess() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  const account = await findCompanyDocumentAccount(userId);
  if (!account || !requireDurableSessionGate(session, account.user)) return null;
  return { userId, companyId: account.companyId, company: account.company };
}
