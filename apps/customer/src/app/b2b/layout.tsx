import type { ReactNode } from "react";
import { B2BWorkspaceProvider } from "@/components/b2b/b2b-workspace-context";
import { resolveServerB2BAccess } from "@/lib/b2b-server";

export default async function B2BLayout({ children }: { children: ReactNode }) {
  const access = await resolveServerB2BAccess();
  return (
    <B2BWorkspaceProvider role={access.ok ? access.context.member.role : null}>
      {children}
    </B2BWorkspaceProvider>
  );
}
