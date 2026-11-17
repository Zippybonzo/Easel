import { resolvePageStyle } from "@/lib/page-style";
import { accessFromLevel, getBaseById, openBase, toSummary } from "@/server/bases/registry";
import type { PageRow } from "@/server/db/queries/pages";
import type { PermissionLevel } from "@/server/permissions/types";
import { PageChrome } from "@/ui/app/shell";
import { WorkspaceGuard } from "@/ui/app/workspace-guard";
import { notFound } from "next/navigation";
import type { BaseBundle } from "../types";
import { BaseScreen } from "./base-screen-entry";

type Ancestor = { id: string; title: string; iconJson: unknown; kind: string };

/** A page of kind "base": the page chrome (breadcrumbs, share, favourite) over the base screen. */
export async function BasePageRoute({
  page,
  level,
  ancestors,
  chrome,
}: {
  page: PageRow;
  level: PermissionLevel;
  ancestors: Ancestor[];
  chrome: { favorite: boolean; published: boolean; openThreads: number };
}) {
  const base = await getBaseById(page.id);
  if (!base) notFound();
  const access = accessFromLevel(level);
  const open = await openBase(base, access, null);
  const bundle: BaseBundle = {
    base: toSummary(base),
    access,
    tables: open.schema.tables,
    fields: open.schema.fields,
    views: open.schema.views,
  };
  return (
    <>
      <WorkspaceGuard workspaceId={page.workspaceId} />
      <PageChrome
        breadcrumbs={[
          ...ancestors.map((a) => ({
            id: a.id,
            title: a.title,
            icon: a.iconJson as never,
            kind: a.kind as "page" | "database" | "base",
          })),
          { id: page.id, title: page.title, icon: page.iconJson as never, kind: "base" as never },
        ]}
        meta={{
          id: page.id,
          title: page.title,
          icon: page.iconJson as never,
          kind: "base" as never,
          fullWidth: true,
          smallText: false,
          font: page.font,
          style: resolvePageStyle(page.styleJson),
          locked: !!page.locked,
          hasCover: false,
          lastEditedAt: page.lastEditedAt,
          favorite: chrome.favorite,
          published: false,
          canEdit: level === "edit" || level === "full",
          canShare: level === "full",
          openThreads: chrome.openThreads,
        }}
      />
      <BaseScreen initial={bundle} />
    </>
  );
}
