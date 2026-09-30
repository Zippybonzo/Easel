import { listTeamspaces } from "@/server/db/queries/teamspaces";
import { visibleTeamspaceIds } from "@/server/permissions";
import { requireShellContext } from "@/server/tenancy/shell";
import { ImportSettings } from "@/ui/app/settings/import";

export const metadata = { title: "Import" };

export default async function ImportPage() {
  const auth = await requireShellContext();
  const teamspaces = await listTeamspaces(auth.workspace.id, await visibleTeamspaceIds(auth));
  return <ImportSettings teamspaces={teamspaces.map((t) => ({ id: t.id, name: t.name }))} />;
}
