import { getAuth } from "@/server/auth/current-user";
import { waitUntil } from "@/server/cf";
import { db } from "@/server/db/client";
import { openThreadCount } from "@/server/db/queries/comments";
import { backlinks, getPage, pageAncestors, recordVisit } from "@/server/db/queries/pages";
import { pageDocuments, pageFavorites, publishedPages } from "@/server/db/schema";
import { atLeast, filterVisiblePageIds, resolvePagePermission } from "@/server/permissions";
import { PageView } from "@/ui/app/page-view";
import { PageChrome } from "@/ui/app/shell";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ pageId: string }>;
}): Promise<Metadata> {
  const { pageId } = await params;
  const page = await getPage(pageId);
  return { title: page?.title || "Untitled" };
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

  const [doc, ancestors, links, published, favorite, threads] = await Promise.all([
    db().query.pageDocuments.findFirst({ where: eq(pageDocuments.pageId, pageId) }),
    pageAncestors(pageId),
    backlinks(pageId),
    db().query.publishedPages.findFirst({ where: eq(publishedPages.pageId, pageId) }),
    auth
      ? db().query.pageFavorites.findFirst({
          where: eq(pageFavorites.pageId, pageId),
        })
      : null,
    openThreadCount(pageId),
  ]);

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
          favorite: !!favorite,
          published: !!published,
          canEdit,
          canShare: level === "full",
          openThreads: threads,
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
        }}
        document={(doc?.snapshotJson ?? []) as any[]}
        canEdit={canEdit}
        backlinks={links.filter((l: any) => visibleBacklinks.has(l.id))}
      />
    </>
  );
}
