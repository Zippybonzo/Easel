import { workspacePath } from "@/lib/paths";
import { trashedPages } from "@/server/db/queries/pages";
import { filterVisiblePageIds } from "@/server/permissions";
import { requireShellContext } from "@/server/tenancy/shell";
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
      <div className="mx-auto w-full max-w-[760px] px-4 py-8 sm:px-12 sm:py-12">
        <h1 className="mb-1 text-[28px] font-bold">Trash</h1>
        <p className="mb-6 text-[14px] text-[var(--text-secondary)]">
          Pages here are deleted for good after 30 days.
        </p>
        <TrashList pages={pages.filter((p: any) => visible.has(p.id))} />
      </div>
    </>
  );
}
