/**
 * Asks signed-in accounts to accept the current Terms and Privacy Policy. An
 * account made before acceptance was recorded, or one that accepted an older
 * version, has not agreed to what is published today.
 */
import { db } from "@avenick/database";
import { TERMS_VERSION } from "@avenick/types/schemas";
import { requireDurableSessionGate } from "./durable-session-gate";

type Session = Parameters<typeof requireDurableSessionGate>[0];

async function signedInAccount(session: Session, roles?: readonly string[]) {
  const id = session?.user?.id;
  if (!id) return null;
  const account = await db.user.findUnique({
    where: { id },
    select: { id: true, role: true, status: true, deletedAt: true, sessionsValidAfter: true, termsVersion: true },
  });
  return account && requireDurableSessionGate(session, account, roles) ? account : null;
}

/** False when unknown: a prompt is never worth a broken page. */
export async function needsTermsAcceptance(session: Session, roles?: readonly string[]): Promise<boolean> {
  try {
    const account = await signedInAccount(session, roles);
    return !!account && account.termsVersion !== TERMS_VERSION;
  } catch {
    return false;
  }
}

export async function acceptCurrentTerms(session: Session, roles?: readonly string[]): Promise<boolean> {
  const account = await signedInAccount(session, roles);
  if (!account) return false;
  await db.user.update({
    where: { id: account.id },
    data: { termsVersion: TERMS_VERSION, termsAcceptedAt: new Date() },
  });
  return true;
}
