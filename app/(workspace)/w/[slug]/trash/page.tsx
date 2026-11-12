import { workspacePath } from "@/lib/paths";
import { trashedPages } from "@/server/db/queries/pages";
import { filterVisiblePageIds } from "@/server/permissions";
import { requireShellContext } from "@/server/tenancy/shell";
import { Screen, ScreenHeader } from "@/ui/app/screen";
import { PageChrome } from "@/ui/app/shell";
import { TrashList } from "@/ui/app/trash-list";

export const metadata = { title: "Trash" };

export default async function TrashPage() {
  const ctx = await requireShellContext();
  const pages = await trashedPages(ctx.workspace.id);
  const visible = await filterVisiblePageIds(
    ctx.user,
    pages.map((p: any) => p.id),
  );

  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "trash", title: "Trash", href: workspacePath(ctx.workspace.slug, "trash") },
        ]}
        meta={null}
      />
      <Screen>
        <ScreenHeader title="Trash" description="Pages here are deleted for good after 30 days." />
        <TrashList pages={pages.filter((p: any) => visible.has(p.id))} />
      </Screen>
    </>
  );
}
