import { workspacePath } from "@/lib/paths";
import { listTeamspaces } from "@/server/db/queries/teamspaces";
import { listMembers } from "@/server/db/queries/workspace";
import { visibleTeamspaceIds } from "@/server/permissions";
import { searchPages } from "@/server/search";
import { requireShellContext } from "@/server/tenancy/shell";
import { SearchResults } from "@/ui/app/search-results";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Search" };

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; teamspaceId?: string; createdBy?: string }>;
}) {
  const auth = await requireShellContext();
  const { q = "", teamspaceId, createdBy } = await searchParams;
  const [result, members, teamspaces] = await Promise.all([
    q
      ? searchPages({
          query: q,
          user: auth.user,
          workspaceId: auth.workspace.id,
          teamspaceId,
          createdBy,
          limit: 30,
        })
      : { hits: [], nextOffset: null },
    listMembers(auth.workspace.id),
    listTeamspaces(auth.workspace.id, await visibleTeamspaceIds(auth)),
  ]);

  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "search", title: "Search", href: workspacePath(auth.workspace.slug, "search") },
        ]}
        meta={null}
      />
      <div className="mx-auto w-full max-w-[760px] px-4 py-8 sm:px-12 sm:py-12">
        <SearchResults
          initialQuery={q}
          initialHits={result.hits}
          members={members.map((m: any) => ({ id: m.id, name: m.global_name || m.username }))}
          teamspaces={teamspaces.map((t) => ({ id: t.id, name: t.name }))}
        />
      </div>
    </>
  );
}
