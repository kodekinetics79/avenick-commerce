"use client";

import { createContext, useContext, type ReactNode } from "react";

const B2BRoleContext = createContext<string | undefined>(undefined);

/** Supplies the server-resolved CompanyMember role to every workspace shell. */
export function B2BRoleProvider({
  role,
  children,
}: {
  role: string | undefined;
  children: ReactNode;
}) {
  return <B2BRoleContext.Provider value={role}>{children}</B2BRoleContext.Provider>;
}

export function useB2BRole() {
  return useContext(B2BRoleContext);
}
