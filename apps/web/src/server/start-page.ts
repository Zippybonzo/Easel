import { isFreshLoad, startPath } from "@/lib/start-page";
import { headers } from "next/headers";
import type { AuthContext } from "./auth/current-user";
import { first } from "./db/client";
import { recentPages } from "./db/queries/pages";
import { sidebarPrefsFor } from "./db/queries/sidebar-prefs";
import { readUserPrefs } from "./db/queries/user-prefs";
import { filterVisiblePageIds } from "./permissions/resolve";

/**
 * The path a fresh load of this workspace should open instead of Home, or null to stay. It's the
 * person's own choice in this workspace (Settings > Sidebar), so someone who never picked one
 * always lands on Home.
 */
export async function startPageRedirect(
  auth: Pick<AuthContext, "user">,
  workspace: { id: string; slug: string },
): Promise<string | null> {
  const h = await headers();
  if (!isFreshLoad((name) => h.get(name), h.get("x-forwarded-host") ?? h.get("host"))) return null;
  const { startPage } = sidebarPrefsFor(await readUserPrefs(auth.user.id), workspace.id);
  if (startPage === "home") return null;
  let lastPageId: string | null = null;
  let pageOk = false;
  if (startPage === "last") {
    const [latest] = await recentPages(auth.user.id, 1, workspace.id);
    const id = latest?.id as string | undefined;
    if (id && (await filterVisiblePageIds(auth.user, [id])).has(id)) lastPageId = id;
  } else if (startPage.startsWith("page:")) {
    const id = startPage.slice(5);
    const row = await first<{ id: string }>(
      "SELECT id FROM pages WHERE id = ? AND workspace_id = ? AND archived = 0",
      [id, workspace.id],
    );
    pageOk = !!row && (await filterVisiblePageIds(auth.user, [id])).has(id);
  }
  return startPath({ slug: workspace.slug, startPage, lastPageId, pageOk });
}
