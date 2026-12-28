import { requireDurableSessionGate } from "@avenick/auth/durable-session-gate";
import { db } from "@avenick/database";

/** HTTP-boundary check for legacy routes without the shared API guard. */
export async function hasDurableCustomerSession(
  session: Parameters<typeof requireDurableSessionGate>[0],
): Promise<boolean> {
  const userId = session?.user?.id;
  if (!userId) return false;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { role: true, status: true, deletedAt: true, sessionsValidAfter: true },
  });
  return requireDurableSessionGate(session, user);
}
