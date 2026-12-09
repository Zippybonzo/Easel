import { workspacePath } from "@/lib/paths";
import { visiblePageTitle } from "@/server/db/queries/pages";
import { listTeamspaces } from "@/server/db/queries/teamspaces";
import { listMembers } from "@/server/db/queries/workspace";
import { visibleTeamspaceIds } from "@/server/permissions";
import { searchPages } from "@/server/search";
import { requireShellContext } from "@/server/tenancy/shell";
import { Screen } from "@/ui/app/screen";
import { SearchResults } from "@/ui/app/search-results";
import { PageChrome } from "@/ui/app/shell";
import {
  activeFilterCount,
  editedRange,
  parseSearchParams,
  searchQueryString,
  validZone,
} from "@/ui/search/search-params";
import { TIMEZONE_COOKIE, TimezoneSync } from "@/ui/search/timezone-sync";
import { cookies } from "next/headers";

export const metadata = { title: "Search" };

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireShellContext();
  const filters = parseSearchParams(await searchParams);
  const searchedAt = new Date();
  // The viewer's zone, as the browser reported it earlier; without one, the server's zone.
  const zone = validZone((await cookies()).get(TIMEZONE_COOKIE)?.value);
  const range = editedRange(filters, searchedAt, zone ?? undefined);
  const [result, members, teamspaces, withinTitle] = await Promise.all([
    filters.q.trim() || activeFilterCount(filters)
      ? searchPages({
          query: filters.q,
          user: auth.user,
          workspaceId: auth.workspace.id,
          teamspaceId: filters.teamspaceId || null,
          privateOnly: filters.private,
          withinPageId: filters.within || null,
          createdBy: filters.createdBy || null,
          editedBy: filters.editedBy || null,
          titleOnly: filters.titleOnly,
          kind: filters.type || null,
          after: range.after,
          before: range.before,
          favorites: filters.favorites,
          shared: filters.shared,
          sort: filters.sort,
          typos: true,
          limit: 30,
        })
      : { hits: [], nextOffset: null },
    listMembers(auth.workspace.id),
    listTeamspaces(auth.workspace.id, await visibleTeamspaceIds(auth)),
    filters.within ? visiblePageTitle(auth.user, filters.within) : null,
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
        <TimezoneSync current={zone} />
        <SearchResults
          // A new address (quick find's "See all results", Back to an earlier search) starts a
          // fresh screen; typing here only rewrites the address in place. A new zone brings
          // fresh results too.
          key={`${searchQueryString(filters)}|${zone ?? ""}`}
          initialFilters={filters}
          initialHits={result.hits}
          initialNextOffset={result.nextOffset}
          searchedAt={searchedAt.toISOString()}
          members={members
            .filter((m: any) => m.status !== "suspended")
            .map((m: any) => ({
              id: m.id,
              name: m.discord_nick || m.global_name || m.username,
              username: m.username,
              avatarUrl: m.avatar_url ?? null,
            }))}
          teamspaces={teamspaces.map((t) => ({ id: t.id, name: t.name }))}
          me={auth.user.id}
          withinTitle={withinTitle}
        />
      </Screen>
    </>
  );
}
