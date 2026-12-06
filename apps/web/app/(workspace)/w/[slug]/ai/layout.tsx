import { resolveAi } from "@/server/ai/config";
import { requireShellContext } from "@/server/tenancy/shell";
import { AiUnavailable } from "@/ui/ai";
import { Screen } from "@/ui/app/screen";

export const metadata = { title: "Easel Agent" };

/**
 * The Easel Agent hub: Chat, Agents, Skills, Connected tools and Watching. Each tab is its own
 * route under here; this only keeps the hub away from people without AI. Each
 * page sets its own breadcrumbs (`PageChrome`): a layout's would overwrite the page's, since
 * a parent's effects run after its children's.
 */
export default async function AiHubLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireShellContext();
  const ai = await resolveAi(ctx.workspace.id, ctx.role);
  const open =
    (ai.reason === null || ai.reason === "over_budget") &&
    (ai.features.agent || ai.features.customAgents || ai.features.connectors);

  return (
    <>
      {open ? (
        children
      ) : (
        <Screen>
          <AiUnavailable reason={ai.reason ?? "workspace_off"} className="mt-16" />
        </Screen>
      )}
    </>
  );
}
