import { coverImageUrl } from "@/lib/cover-url";
import { resolvePageStyle } from "@/lib/page-style";
import { mightBeUntouched } from "@/lib/untouched-page";
import { agentOfPage } from "@/server/ai/agents/page-summary";
import { getAuth } from "@/server/auth/current-user";
import { waitUntil } from "@/server/cf";
import { db } from "@/server/db/client";
import { loadDatabase } from "@/server/db/queries/database";
import { discardedLanding, isDiscarded } from "@/server/db/queries/discard";
import {
  backlinks,
  getPage,
  onlyVisible,
  pageAncestors,
  pageChromeState,
  recordVisit,
  visiblePageTitle,
} from "@/server/db/queries/pages";
import { loadRow } from "@/server/db/queries/rows";
import { noAccessState } from "@/server/db/queries/shares";
import { pageDocuments } from "@/server/db/schema";
import { syncPageFileRefs } from "@/server/files";
import { isMailDatabase } from "@/server/mail/database";
import { atLeast, resolvePagePermission } from "@/server/permissions";
import { resolveShellWorkspace } from "@/server/tenancy/shell";
import { pageExtrasOf } from "@/server/wiki/verification";
import { AgentPageBanner } from "@/ui/ai/agents/agent-page-banner";
import { NoAccess } from "@/ui/app/no-access";
import { PageView } from "@/ui/app/page-view";
import { PageChrome } from "@/ui/app/shell";
import { TrashedBanner } from "@/ui/app/trashed-banner";
import { WorkspaceGuard } from "@/ui/app/workspace-guard";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { preload } from "react-dom";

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
  // Everything that does not depend on who is asking starts now, alongside the session
  // lookup, instead of after it and after the permission check: the rows are only used once
  // the level below says the viewer may see them, so a denied request merely wastes a few
  // indexed reads. This takes one to two sequential D1 round trips off every page load.
  const pageRow = getPage(pageId);
  // Drizzle queries run on every `.then`, so settle this one into a real promise first.
  const docRow = Promise.resolve(
    db().query.pageDocuments.findFirst({
      columns: { snapshotJson: true },
      where: eq(pageDocuments.pageId, pageId),
    }),
  );
  const ancestorRows = pageAncestors(pageId);
  const backlinkRows = backlinks(pageId);
  for (const pending of [pageRow, docRow, ancestorRows, backlinkRows]) pending.catch(() => {});

  const auth = await getAuth();
  const user = auth?.user ?? null;
  const levelPromise = resolvePagePermission(user, pageId);
  // A database's schema is what its client store would fetch first; render it here instead,
  // beside the permission check (whose result it only waits on to fill in `canEdit`).
  const databaseDto = pageRow.then((row) =>
    row?.kind === "database"
      ? loadDatabase(pageId, null, { viewer: user, level: levelPromise }).catch(() => null)
      : null,
  );
  databaseDto.catch(() => {});
  // A page in a database: its database's schema and its own values, rendered here too, so the
  // properties and the body arrive with the page instead of after two more requests from the
  // browser. The schema only goes out if the viewer may open the database itself (as
  // GET /api/databases/:id checks); the values follow the row page's own access.
  const rowOf = pageRow.then((row) =>
    row?.kind === "page" && row.databaseId ? row.databaseId : null,
  );
  const rowDatabaseLevel = rowOf.then((databaseId) =>
    databaseId ? resolvePagePermission(user, databaseId) : ("none" as const),
  );
  const rowDatabase = rowOf.then((databaseId) =>
    databaseId
      ? loadDatabase(databaseId, null, { viewer: user, level: rowDatabaseLevel }).catch(() => null)
      : null,
  );
  const rowValues = rowOf.then((databaseId) =>
    databaseId ? loadRow(pageId, databaseId).catch(() => null) : null,
  );
  for (const pending of [rowDatabaseLevel, rowDatabase, rowValues]) pending.catch(() => {});
  // Shared with the layout on a full load; a soft navigation reads it from the isolate caches.
  const rolePromise = resolveShellWorkspace().then((ctx) => ctx?.role ?? null);
  rolePromise.catch(() => {});
  const [level, page, doc, ancestors, links, chrome, database, role, rowDbLevel, rowDb, row] =
    await Promise.all([
      levelPromise,
      pageRow,
      docRow,
      ancestorRows.then((rows) => onlyVisible(user, rows)),
      user ? backlinkRows.then((rows) => onlyVisible(user, rows)) : [],
      pageChromeState(user?.id ?? null, pageId),
      databaseDto,
      rolePromise,
      rowDatabaseLevel,
      rowDatabase,
      rowValues,
    ]);
  if (level === "none") {
    // A member who can't open an existing page may ask for it; anything else is "not found".
    const blocked = user ? await noAccessState(user, pageId) : null;
    if (blocked) return <NoAccess pageId={pageId} {...blocked} />;
    notFound();
  }
  if (!page) notFound();
  // A page discarded as unused (a back button, an old link): its parent, or Home, instead.
  if (isDiscarded(page)) redirect(await discardedLanding(pageId));

  waitUntil(
    syncPageFileRefs(pageId, {
      blocks: (doc?.snapshotJson ?? []) as unknown[],
      icon: page.iconJson,
      cover: page.coverJson,
    }).catch(() => {}),
  );
  if (user) waitUntil(recordVisit(user.id, pageId));
  if (page.kind === "base") {
    const { BasePageRoute } = await import("@/bases/ui/base-page-route");
    return <BasePageRoute page={page} level={level} ancestors={ancestors} chrome={chrome} />;
  }

  // A page in Trash opens read-only, with a banner to restore it or delete it for good.
  const trashed = !!page.archived;
  const canEdit = atLeast(level, "edit") && !trashed;
  const extras = await pageExtrasOf(page, level, role);
  // An agent's own page says whose it is (its title is also its breadcrumb).
  const agentOwner =
    page.parentType === "agent" ? await agentOfPage(page.workspaceId, page.parentId) : null;

  // The cover is a CSS background, which the browser would only discover after hydration.
  // Preloading starts the download with the HTML instead.
  const coverUrl = coverImageUrl(page.coverJson);
  if (coverUrl) preload(coverUrl, { as: "image", fetchPriority: "high" });

  return (
    <>
      <WorkspaceGuard workspaceId={page.workspaceId} />
      <PageChrome
        breadcrumbs={[
          ...ancestors.map((a) => ({
            id: a.id,
            title: a.title,
            firstLine: a.firstLine,
            icon: a.iconJson,
            kind: a.kind as "page" | "database",
          })),
          {
            id: page.id,
            title: page.title,
            firstLine: page.firstLine,
            icon: page.iconJson,
            kind: page.kind as any,
          },
        ]}
        meta={{
          id: page.id,
          title: page.title,
          firstLine: page.firstLine,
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
      {trashed ? <TrashedBanner pageId={page.id} canManage={level === "full"} /> : null}
      {agentOwner ? <AgentPageBanner {...agentOwner} /> : null}
      <PageView
        page={{
          id: page.id,
          lastEditedAt: page.lastEditedAt,
          lastEditedBy: page.lastEditedBy,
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
          mailRow: page.databaseId
            ? await isMailDatabase(page.databaseId).catch(() => false)
            : false,
          wiki: !!(page.pageSettingsJson as { wiki?: boolean } | null)?.wiki,
          firstLine: page.firstLine,
          // Leaving might discard it as unused; the server decides when asked (./discard.ts).
          untouched:
            canEdit &&
            mightBeUntouched(
              {
                kind: page.kind,
                parentType: page.parentType,
                databaseId: page.databaseId,
                title: page.title,
                description: page.description ?? "",
                hasIcon: !!page.iconJson,
                hasCover: !!page.coverJson,
                locked: !!page.locked,
                archived: !!page.archived,
                isTemplate: !!(page.propertiesCacheJson as { __is_template?: unknown } | null)
                  ?.__is_template,
                createdBy: page.createdBy,
                createdAt: page.createdAt,
              },
              user?.id ?? null,
              Date.now(),
            ),
        }}
        document={(doc?.snapshotJson ?? []) as any[]}
        canEdit={canEdit}
        canLock={level === "full" && !trashed}
        backlinks={links}
        database={database ?? (rowDbLevel !== "none" ? rowDb : null)}
        row={row}
        extras={extras}
      />
    </>
  );
}
