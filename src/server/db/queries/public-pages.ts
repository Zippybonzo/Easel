import { cache } from "react";
import { all } from "../client";
import { getPage } from "./pages";
import { pageByWorkspaceSlug } from "./shares";

export const loadPublicPage = cache(async (workspaceSlug: string, slug: string) => {
  const found = await pageByWorkspaceSlug(workspaceSlug, slug);
  if (!found) return null;
  const page = await getPage(found.published.pageId);
  if (!page || page.archived || page.workspaceId !== found.workspace.id) return null;
  return { ...found, page };
});

// Only sub-pages that are themselves published: an unpublished child is private, so even its
// title stays off the public page.
export type PublicChild = {
  id: string;
  title: string;
  icon_json: string | null;
  slug: string | null;
};

export async function publicChildren(pageId: string, workspaceId: string): Promise<PublicChild[]> {
  return all<PublicChild>(
    `SELECT c.id, c.title, c.icon_json, pp.slug
     FROM pages c
     JOIN published_pages pp ON pp.page_id = c.id AND pp.workspace_id = c.workspace_id
     WHERE c.parent_id = ? AND c.parent_type IN ('page','database') AND c.archived = 0
       AND c.workspace_id = ?
     ORDER BY c.sort_index`,
    [pageId, workspaceId],
  );
}
