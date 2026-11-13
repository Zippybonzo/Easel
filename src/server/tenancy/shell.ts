import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { type AuthContext, getAuth } from "../auth/current-user";
import { workspaceOfPage } from "../db/queries/lookup";
import { ensureStarterPage } from "../onboarding/starter";
import { type WorkspaceContext, requireWorkspaceContext } from "./context";
import { getWorkspaceBySlug } from "./workspaces";

const PAGE_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export async function pathWorkspaceId(): Promise<string | null> {
  const path = (await headers()).get("x-easel-path") ?? "/";
  const [first_, second] = path.split("/").filter(Boolean);
  if (first_ === "w" && second) return (await getWorkspaceBySlug(second))?.id ?? null;
  if (first_ && PAGE_ID.test(first_)) return workspaceOfPage(first_);
  return null;
}

async function findShellWorkspace(): Promise<WorkspaceContext | null> {
  const fromPath = await pathWorkspaceId();
  if (fromPath) {
    const ctx = await requireWorkspaceContext({ workspaceId: fromPath }).catch(() => null);
    if (ctx) return ctx;
  }
  return requireWorkspaceContext().catch(() => null);
}

/**
 * Once per request: every workspace layout and screen awaits this, so a new member's
 * "Getting started" page exists before the sidebar and Home read their pages.
 */
const shellWorkspace = cache(async (): Promise<WorkspaceContext | null> => {
  const ctx = await findShellWorkspace();
  if (ctx) await ensureStarterPage(ctx);
  return ctx;
});

export async function resolveShellWorkspace(_auth?: AuthContext): Promise<WorkspaceContext | null> {
  return shellWorkspace();
}

export async function requireShellContext(): Promise<WorkspaceContext> {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const ctx = await resolveShellWorkspace(auth);
  if (!ctx) redirect("/welcome");
  return ctx;
}
