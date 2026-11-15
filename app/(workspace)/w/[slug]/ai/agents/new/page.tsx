import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { NewAgent } from "@/ui/ai/agents/new-agent";
import { PageChrome } from "@/ui/app/shell";
import { Suspense } from "react";

export const metadata = { title: "New agent" };

export default async function NewAgentPage() {
  const ctx = await requireShellContext();
  const base = workspacePath(ctx.workspace.slug, "ai/agents");
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "ai-agents", title: "Custom agents", href: base },
          { id: "ai-agent-new", title: "New agent", href: `${base}/new` },
        ]}
        meta={null}
      />
      <Suspense>
        <NewAgent />
      </Suspense>
    </>
  );
}
