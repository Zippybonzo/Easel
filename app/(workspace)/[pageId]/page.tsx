import { resolvePageStyle } from "@/lib/page-style";
import { getAuth } from "@/server/auth/current-user";
import { waitUntil } from "@/server/cf";
import { db } from "@/server/db/client";
import {
  backlinks,
  getPage,
  onlyVisible,
  pageAncestors,
  pageChromeState,
  recordVisit,
  visiblePageTitle,
} from "@/server/db/queries/pages";
import { pageDocuments } from "@/server/db/schema";
import { syncPageFileRefs } from "@/server/files";
import { atLeast, resolvePagePermission } from "@/server/permissions";
import { PageView } from "@/ui/app/page-view";
import { PageChrome } from "@/ui/app/shell";
import { WorkspaceGuard } from "@/ui/app/workspace-guard";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ pageId: string }>;
}): Promise<Metadata> {
  const { pageId } = await params;
  const auth = await getAuth();
  const title = await visiblePageTitle(auth?.user ?? null, pageId);
  return title ? { title } : {};
}

export default async function PageRoute({
  params,
}: {
  params: Promise<{ pageId: string }>;
}) {
  const { pageId } = await params;
  const auth = await getAuth();
  const user = auth?.user ?? null;
  const [level, page] = await Promise.all([resolvePagePermission(user, pageId), getPage(pageId)]);
  if (level === "none") notFound();
  if (!page) notFound();

  const [doc, ancestors, links, chrome] = await Promise.all([
    db().query.pageDocuments.findFirst({
      columns: { snapshotJson: true },
      where: eq(pageDocuments.pageId, pageId),
    }),
    pageAncestors(pageId).then((rows) => onlyVisible(user, rows)),
    user ? backlinks(pageId).then((rows) => onlyVisible(user, rows)) : [],
    pageChromeState(user?.id ?? null, pageId),
  ]);

  waitUntil(
    syncPageFileRefs(pageId, {
      blocks: (doc?.snapshotJson ?? []) as unknown[],
      icon: page.iconJson,
      cover: page.coverJson,
    }).catch(() => {}),
  );
  if (user) waitUntil(recordVisit(user.id, pageId));

  const canEdit = atLeast(level, "edit");

  return (
    <>
      <WorkspaceGuard workspaceId={page.workspaceId} />
      <PageChrome
        breadcrumbs={[
          ...ancestors.map((a) => ({
            id: a.id,
            title: a.title,
            icon: a.iconJson,
            kind: a.kind as "page" | "database",
          })),
          { id: page.id, title: page.title, icon: page.iconJson, kind: page.kind as any },
        ]}
        meta={{
          id: page.id,
          title: page.title,
          icon: page.iconJson,
          kind: page.kind as "page" | "database",
          fullWidth: !!page.fullWidth,
          smallText: !!page.smallText,
          font: page.font,
          style: resolvePageStyle(page.styleJson),
          locked: !!page.locked,
          hasCover: !!page.coverJson,
          lastEditedAt: page.lastEditedAt,
          favorite: chrome.favorite,
          published: chrome.published,
          canEdit,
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
          kind: page.kind as "page" | "database",
          fullWidth: !!page.fullWidth,
          smallText: !!page.smallText,
          font: page.font,
          style: resolvePageStyle(page.styleJson),
          locked: !!page.locked,
          databaseId: page.databaseId,
          teamspaceId: page.teamspaceId,
          wiki: !!(page.pageSettingsJson as { wiki?: boolean } | null)?.wiki,
        }}
        document={(doc?.snapshotJson ?? []) as any[]}
        canEdit={canEdit}
        backlinks={links}
      />
    </>
  );
}
