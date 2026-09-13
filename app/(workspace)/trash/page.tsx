import { getAuth } from "@/server/auth/current-user";
import { trashedPages } from "@/server/db/queries/pages";
import { filterVisiblePageIds } from "@/server/permissions";
import { PageChrome } from "@/ui/app/shell";
import { TrashList } from "@/ui/app/trash-list";

export const metadata = { title: "Trash" };

export default async function TrashPage() {
  const auth = await getAuth();
  if (!auth) return null;
  const pages = await trashedPages();
  const visible = await filterVisiblePageIds(
    auth.user,
    pages.map((p: any) => p.id),
  );

  return (
    <>
      <PageChrome breadcrumbs={[{ id: "trash", title: "Trash" }]} meta={null} />
      <div className="mx-auto w-full max-w-[760px] px-12 py-12">
        <h1 className="mb-1 text-[28px] font-bold">Trash</h1>
        <p className="mb-6 text-[14px] text-[var(--text-secondary)]">
          Pages here are deleted for good after 30 days.
        </p>
        <TrashList pages={pages.filter((p: any) => visible.has(p.id))} />
      </div>
    </>
  );
}
