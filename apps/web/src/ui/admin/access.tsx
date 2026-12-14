"use client";

import { type AdminRole, type AdminScope, roleCan } from "@/lib/admin-rbac";
import { type ReactNode, createContext, useContext } from "react";

const AccessContext = createContext<AdminRole>("viewer");

/** Tells the console's screens which role is signed in, so they hide what it cannot do. */
export function AdminAccessProvider({ role, children }: { role: AdminRole; children: ReactNode }) {
  return <AccessContext.Provider value={role}>{children}</AccessContext.Provider>;
}

export const useAdminRole = (): AdminRole => useContext(AccessContext);

/** Whether the signed-in administrator's role holds the scope. The server checks it again. */
export function useAdminCan(scope: AdminScope): boolean {
  return roleCan(useContext(AccessContext), scope);
}

/** Children only for a role that holds the scope. */
export function Can({
  scope,
  children,
  fallback = null,
}: { scope: AdminScope; children: ReactNode; fallback?: ReactNode }) {
  return useAdminCan(scope) ? children : fallback;
}
