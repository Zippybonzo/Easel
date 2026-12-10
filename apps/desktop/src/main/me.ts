import type { AccountWorkspace, ChromeUser } from "../shared/ipc";

export type MeResponse = {
  user?: { name?: string; avatarUrl?: string | null; email?: string | null } | null;
  workspaces?: unknown;
};

const str = (value: unknown, max = 512): string | null =>
  typeof value === "string" && value.length <= max ? value : null;

/**
 * Who /api/me says we are, with the workspaces that can be opened now (not those whose access
 * is paused, or that were suspended or deleted), for the web's workspace menu.
 */
export function userFromMe(body: MeResponse): ChromeUser {
  const workspaces: AccountWorkspace[] = [];
  for (const raw of Array.isArray(body.workspaces) ? body.workspaces.slice(0, 200) : []) {
    const w = (raw ?? {}) as Record<string, unknown>;
    const slug = str(w.slug, 128);
    const name = str(w.name);
    if (!slug || name === null) continue;
    if ((w.membershipStatus ?? "active") !== "active" || (w.status ?? "active") !== "active")
      continue;
    workspaces.push({
      slug,
      name,
      iconFileId: str(w.iconFileId, 128),
      guildIcon: str(w.guildIcon, 2048),
    });
  }
  return {
    name: str(body.user?.name) ?? "",
    avatarUrl: str(body.user?.avatarUrl, 2048),
    email: str(body.user?.email),
    workspaces,
  };
}
