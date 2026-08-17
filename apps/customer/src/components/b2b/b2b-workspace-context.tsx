"use client";

import { createContext, useContext, type ReactNode } from "react";

const B2BRoleContext = createContext<string | null>(null);

export function B2BWorkspaceProvider({ role, children }: { role: string | null; children: ReactNode }) {
  return <B2BRoleContext.Provider value={role}>{children}</B2BRoleContext.Provider>;
}

export function useB2BRole() {
  return useContext(B2BRoleContext);
}
