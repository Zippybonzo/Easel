import { getAuth } from "@/server/auth/current-user";
import { listTeamspaces } from "@/server/db/queries/teamspaces";
import { listMembers } from "@/server/db/queries/workspace";
import { visibleTeamspaceIds } from "@/server/permissions";
import { searchPages } from "@/server/search";
import { SearchResults } from "@/ui/app/search-results";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Search" };

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; teamspaceId?: string; createdBy?: string }>;
}) {
  const auth = await getAuth();
  if (!auth) return null;
  const { q = "", teamspaceId, createdBy } = await searchParams;
  const [result, members, teamspaces] = await Promise.all([
    q
      ? searchPages({ query: q, user: auth.user, teamspaceId, createdBy, limit: 30 })
      : { hits: [], nextOffset: null },
    listMembers(),
    listTeamspaces(await visibleTeamspaceIds(auth.user)),
  ]);

  return (
    <>
      <PageChrome breadcrumbs={[{ id: "search", title: "Search" }]} meta={null} />
      <div className="mx-auto w-full max-w-[760px] px-12 py-12">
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
