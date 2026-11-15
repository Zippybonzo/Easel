import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { AgentsGallery } from "@/ui/ai/agents/gallery";
import { AiHubScreen } from "@/ui/ai/hub/screen";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Agents" };

export default async function AgentsPage() {
  const ctx = await requireShellContext();
  return (
    <>
      <PageChrome
        breadcrumbs={[
          {
            id: "ai-agents",
            title: "Agents",
            href: workspacePath(ctx.workspace.slug, "ai/agents"),
          },
        ]}
        meta={null}
      />
      <AiHubScreen width="wide">
        <AgentsGallery />
      </AiHubScreen>
    </>
  );
}
