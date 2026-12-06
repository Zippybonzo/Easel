import { resolvePageStyle } from "@/lib/page-style";
import { getAuth } from "@/server/auth/current-user";
import { first } from "@/server/db/client";
import { loadDatabase } from "@/server/db/queries/database";
import {
  getPage,
  onlyVisible,
  pageAncestors,
  pageChromeState,
  visiblePageTitle,
} from "@/server/db/queries/pages";
import { atLeast, resolvePagePermission } from "@/server/permissions";
import { resolveShellWorkspace } from "@/server/tenancy/shell";
import { pageExtrasOf } from "@/server/wiki/verification";
import { PageView } from "@/ui/app/page-view";
import { PageChrome } from "@/ui/app/shell";
import { WorkspaceGuard } from "@/ui/app/workspace-guard";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ pageId: string; viewId: string }>;
}): Promise<Metadata> {
  const { pageId } = await params;
  const auth = await getAuth();
  const title = await visiblePageTitle(auth?.user ?? null, pageId);
  return title ? { title } : {};
}

export default async function ViewRoute({
  params,
}: {
  params: Promise<{ pageId: string; viewId: string }>;
}) {
  const { pageId, viewId } = await params;
  const ancestorRows = pageAncestors(pageId);
  ancestorRows.catch(() => {});
  const auth = await getAuth();
  const user = auth?.user ?? null;
  const levelPromise = resolvePagePermission(user, pageId);
  // Same seed as the page route: the store would otherwise fetch the schema before any rows.
  const database = loadDatabase(pageId, null, { viewer: user, level: levelPromise }).catch(
    () => null,
  );
  const rolePromise = resolveShellWorkspace().then((ctx) => ctx?.role ?? null);
  rolePromise.catch(() => {});
  const [level, page, view, ancestors, chrome, schema, role] = await Promise.all([
    levelPromise,
    getPage(pageId),
    first(
      "SELECT 1 AS ok FROM views WHERE id = ? AND (container_id = ? OR (database_id = ? AND container_id IS NULL))",
      [viewId, pageId, pageId],
    ),
    ancestorRows.then((rows) => onlyVisible(user, rows)),
    pageChromeState(user?.id ?? null, pageId),
    database,
    rolePromise,
  ]);
  if (level === "none") notFound();
  if (!page || page.kind !== "database" || !view) notFound();
  const wiki = !!(page.pageSettingsJson as { wiki?: boolean } | null)?.wiki;
  const doc = wiki
    ? await first<{ snapshot_json: string | null }>(
        "SELECT snapshot_json FROM page_documents WHERE page_id = ?",
        [pageId],
      )
    : null;

  return (
    <>
      <WorkspaceGuard workspaceId={page.workspaceId} />
      <PageChrome
        breadcrumbs={[
          ...ancestors.map((a) => ({ id: a.id, title: a.title, icon: a.iconJson })),
          { id: page.id, title: page.title, icon: page.iconJson, kind: "database" as const },
        ]}
        meta={{
          id: page.id,
          title: page.title,
          icon: page.iconJson,
          kind: "database",
          fullWidth: !!page.fullWidth,
          smallText: !!page.smallText,
          font: page.font,
          style: resolvePageStyle(page.styleJson),
          locked: !!page.locked,
          hasCover: !!page.coverJson,
          lastEditedAt: page.lastEditedAt,
          favorite: chrome.favorite,
          published: chrome.published,
          canEdit: atLeast(level, "edit"),
          canShare: level === "full",
          openThreads: chrome.openThreads,
        }}
      />
      <PageView
        page={{
          id: page.id,
          title: page.title,
          description: page.description ?? "",
          icon: page.iconJson as any,
          cover: page.coverJson as any,
          kind: "database",
          fullWidth: !!page.fullWidth,
          smallText: !!page.smallText,
          font: page.font,
          style: resolvePageStyle(page.styleJson),
          locked: !!page.locked,
          databaseId: null,
          teamspaceId: page.teamspaceId,
          wiki,
        }}
        document={doc?.snapshot_json ? JSON.parse(doc.snapshot_json) : []}
        canEdit={atLeast(level, "edit")}
        canLock={level === "full"}
        backlinks={[]}
        viewId={viewId}
        database={schema}
        extras={await pageExtrasOf(page, level, role)}
      />
    </>
  );
}
