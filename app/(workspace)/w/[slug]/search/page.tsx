import { workspacePath } from "@/lib/paths";
import { listTeamspaces } from "@/server/db/queries/teamspaces";
import { listMembers } from "@/server/db/queries/workspace";
import { visibleTeamspaceIds } from "@/server/permissions";
import { searchPages } from "@/server/search";
import { requireShellContext } from "@/server/tenancy/shell";
import { Screen } from "@/ui/app/screen";
import { SearchResults } from "@/ui/app/search-results";
import { PageChrome } from "@/ui/app/shell";
import { editedAfter, parseSearchParams, searchQueryString } from "@/ui/search/search-params";

export const metadata = { title: "Search" };

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireShellContext();
  const filters = parseSearchParams(await searchParams);
  const searchedAt = new Date();
  const [result, members, teamspaces] = await Promise.all([
    filters.q.trim()
      ? searchPages({
          query: filters.q,
          user: auth.user,
          workspaceId: auth.workspace.id,
          teamspaceId: filters.teamspaceId || null,
          createdBy: filters.createdBy || null,
          titleOnly: filters.titleOnly,
          kinds: filters.type ? [filters.type] : undefined,
          after: editedAfter(filters.edited, searchedAt),
          sort: filters.sort,
          typos: true,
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
      <Screen>
        <SearchResults
          // A new address (quick find's "See all results", Back to an earlier search) starts a
          // fresh screen; typing here only rewrites the address in place.
          key={searchQueryString(filters)}
          initialFilters={filters}
          initialHits={result.hits}
          initialNextOffset={result.nextOffset}
          searchedAt={searchedAt.toISOString()}
          members={members.map((m: any) => ({ id: m.id, name: m.global_name || m.username }))}
          teamspaces={teamspaces.map((t) => ({ id: t.id, name: t.name }))}
        />
      </Screen>
    </>
  );
}
