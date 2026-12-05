import type { ReactNode } from "react";
import { B2BRoleProvider } from "@/components/b2b/b2b-role-context";
import { getServerB2BContext } from "@/lib/b2b-server";

export const dynamic = "force-dynamic";

export default async function B2BLayout({ children }: { children: ReactNode }) {
  const context = await getServerB2BContext();
  return <B2BRoleProvider role={context?.member.role}>{children}</B2BRoleProvider>;
}
