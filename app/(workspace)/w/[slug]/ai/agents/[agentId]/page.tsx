import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { AgentEditorScreen } from "@/ui/ai/agents/editor-screen";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Agent" };

export default async function AgentPage({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await params;
  const ctx = await requireShellContext();
  const base = workspacePath(ctx.workspace.slug, "ai/agents");
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "ai-agents", title: "Custom agents", href: base },
          { id: `ai-agent-${agentId}`, title: "Agent", href: `${base}/${agentId}` },
        ]}
        meta={null}
      />
      <AgentEditorScreen agentId={agentId} />
    </>
  );
}
