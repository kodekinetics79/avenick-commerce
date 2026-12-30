import type { InvoiceBuyer } from "@avenick/database";
import { auth } from "@/lib/auth-instance";
import { getB2BContext } from "@/lib/b2b";
import { hasDurableCustomerSession } from "@/lib/durable-session";

/**
 * Who is asking for an invoice: the signed-in user and, from their durable
 * membership, their company. Null for a signed-out or revoked session.
 */
export async function invoiceBuyer(): Promise<InvoiceBuyer | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !(await hasDurableCustomerSession(session))) return null;
  const company = await getB2BContext();
  return { userId, companyId: company?.companyId ?? null };
}
