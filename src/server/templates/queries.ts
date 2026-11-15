import { badRequest } from "@/lib/errors";
import { all, db, first } from "@/server/db/client";
import { pageDocuments, pages } from "@/server/db/schema";
import { eq } from "drizzle-orm";

export type WorkspacePageTemplate = {
  id: string;
  title: string;
  icon_json: string | null;
  updated_at: string;
};

export async function workspacePageTemplates(
  workspaceId: string,
  limit = 200,
): Promise<WorkspacePageTemplate[]> {
  return all<WorkspacePageTemplate>(
    `SELECT p.id, p.title, p.icon_json, p.updated_at
     FROM pages p
     WHERE p.workspace_id = ? AND p.archived = 0 AND p.kind = 'page' AND p.database_id IS NULL
     AND p.parent_type <> 'agent'
     AND json_extract(p.properties_cache_json, '$.__is_template') = 1
     ORDER BY p.updated_at DESC LIMIT ?`,
    [workspaceId, limit],
  );
}

export async function isPageTemplate(pageId: string): Promise<boolean> {
  const row = await first<{ flag: number | null }>(
    "SELECT json_extract(properties_cache_json, '$.__is_template') AS flag FROM pages WHERE id = ? AND database_id IS NULL",
    [pageId],
  );
  return row?.flag === 1;
}

export async function setPageTemplate(pageId: string, on: boolean): Promise<void> {
  const page = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  if (!page) return;
  // An agent's page is its own: copying it out as a template would hand its memory to every new page.
  if (on && page.parentType === "agent")
    throw badRequest("An agent’s page can’t be used as a template.");
  const rest = Object.entries((page.propertiesCacheJson ?? {}) as Record<string, unknown>).filter(
    ([key]) => key !== "__is_template",
  );
  const cache = Object.fromEntries(on ? [...rest, ["__is_template", true]] : rest);
  await db().update(pages).set({ propertiesCacheJson: cache }).where(eq(pages.id, pageId));
}

export async function pageSnapshot(pageId: string): Promise<unknown[]> {
  const doc = await db().query.pageDocuments.findFirst({
    where: eq(pageDocuments.pageId, pageId),
  });
  return (doc?.snapshotJson ?? []) as unknown[];
}
