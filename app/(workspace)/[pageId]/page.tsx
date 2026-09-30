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
import { atLeast, filterVisiblePageIds, resolvePagePermission } from "@/server/permissions";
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
  const level = await resolvePagePermission(auth?.user ?? null, pageId);
  if (level === "none") notFound();

  const page = await getPage(pageId);
  if (!page) notFound();

  const [doc, ancestors, links, chrome] = await Promise.all([
    db().query.pageDocuments.findFirst({ where: eq(pageDocuments.pageId, pageId) }),
    pageAncestors(pageId).then((rows) => onlyVisible(auth?.user ?? null, rows)),
    backlinks(pageId),
    pageChromeState(auth?.user.id ?? null, pageId),
  ]);

  await syncPageFileRefs(pageId, {
    blocks: (doc?.snapshotJson ?? []) as unknown[],
    icon: page.iconJson,
    cover: page.coverJson,
  }).catch(() => {});

  const visibleBacklinks = auth
    ? await filterVisiblePageIds(
        auth.user,
        links.map((l: any) => l.id),
      )
    : new Set<string>();

  if (auth) waitUntil(recordVisit(auth.user.id, pageId));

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
          locked: !!page.locked,
          databaseId: page.databaseId,
          teamspaceId: page.teamspaceId,
          wiki: !!(page.pageSettingsJson as { wiki?: boolean } | null)?.wiki,
        }}
        document={(doc?.snapshotJson ?? []) as any[]}
        canEdit={canEdit}
        backlinks={links.filter((l: any) => visibleBacklinks.has(l.id))}
      />
    </>
  );
}
