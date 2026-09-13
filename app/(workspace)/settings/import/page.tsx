import { getAuth } from "@/server/auth/current-user";
import { listTeamspaces } from "@/server/db/queries/teamspaces";
import { visibleTeamspaceIds } from "@/server/permissions";
import { ImportSettings } from "@/ui/app/settings/import";

export const metadata = { title: "Import" };

export default async function ImportPage() {
  const auth = await getAuth();
  if (!auth) return null;
  const teamspaces = await listTeamspaces(await visibleTeamspaceIds(auth.user));
  return <ImportSettings teamspaces={teamspaces.map((t) => ({ id: t.id, name: t.name }))} />;
}
