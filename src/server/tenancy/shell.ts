import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { type AuthContext, getAuth } from "../auth/current-user";
import { first } from "../db/client";
import { type WorkspaceContext, requireWorkspaceContext } from "./context";
import { getWorkspaceBySlug } from "./workspaces";

const PAGE_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export async function pathWorkspaceId(): Promise<string | null> {
  const path = (await headers()).get("x-easel-path") ?? "/";
  const [first_, second] = path.split("/").filter(Boolean);
  if (first_ === "w" && second) return (await getWorkspaceBySlug(second))?.id ?? null;
  if (first_ && PAGE_ID.test(first_)) {
    const row = await first<{ workspace_id: string | null }>(
      "SELECT workspace_id FROM pages WHERE id = ?",
      [first_],
    );
    return row?.workspace_id ?? null;
  }
  return null;
}

export async function resolveShellWorkspace(_auth: AuthContext): Promise<WorkspaceContext | null> {
  const fromPath = await pathWorkspaceId();
  if (fromPath) {
    const ctx = await requireWorkspaceContext({ workspaceId: fromPath }).catch(() => null);
    if (ctx) return ctx;
  }
  return requireWorkspaceContext().catch(() => null);
}

export async function requireShellContext(): Promise<WorkspaceContext> {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const ctx = await resolveShellWorkspace(auth);
  if (!ctx) redirect("/welcome");
  return ctx;
}
