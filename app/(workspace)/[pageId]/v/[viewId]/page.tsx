import { getAuth } from "@/server/auth/current-user";
import { getPage, pageAncestors } from "@/server/db/queries/pages";
import { atLeast, resolvePagePermission } from "@/server/permissions";
import { PageView } from "@/ui/app/page-view";
import { PageChrome } from "@/ui/app/shell";
import { notFound } from "next/navigation";

export default async function ViewRoute({
  params,
}: {
  params: Promise<{ pageId: string; viewId: string }>;
}) {
  const { pageId, viewId } = await params;
  const auth = await getAuth();
  const level = await resolvePagePermission(auth?.user ?? null, pageId);
  if (level === "none") notFound();
  const page = await getPage(pageId);
  if (!page || page.kind !== "database") notFound();
  const ancestors = await pageAncestors(pageId);

  return (
    <>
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
          locked: !!page.locked,
          hasCover: !!page.coverJson,
          lastEditedAt: page.lastEditedAt,
          favorite: false,
          published: false,
          canEdit: atLeast(level, "edit"),
          canShare: level === "full",
          openThreads: 0,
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
          locked: !!page.locked,
          databaseId: null,
          teamspaceId: page.teamspaceId,
        }}
        document={[]}
        canEdit={atLeast(level, "edit")}
        backlinks={[]}
        viewId={viewId}
      />
    </>
  );
}
