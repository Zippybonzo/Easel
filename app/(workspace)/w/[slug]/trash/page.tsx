import { workspacePath } from "@/lib/paths";
import { visibleTrash } from "@/server/db/queries/trash";
import { visibleTeamspaceIds } from "@/server/permissions";
import { requireShellContext } from "@/server/tenancy/shell";
import { Screen, ScreenHeader } from "@/ui/app/screen";
import { PageChrome } from "@/ui/app/shell";
import { TrashList } from "@/ui/app/trash-list";

export const metadata = { title: "Trash" };

export default async function TrashPage() {
  const ctx = await requireShellContext();
  const pages = await visibleTrash(ctx.user, ctx.workspace.id, await visibleTeamspaceIds(ctx));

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
        <TrashList pages={pages} />
      </Screen>
    </>
  );
}
