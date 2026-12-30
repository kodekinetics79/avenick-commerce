import { auth } from "@/lib/auth-instance";
import { hasDurableCustomerSession } from "@/lib/durable-session";

/** The signed-in user whose account is still in good standing, or null. */
export async function signedInBuyerId(): Promise<string | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  return (await hasDurableCustomerSession(session)) ? session.user.id : null;
}
