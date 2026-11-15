import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { AgentsGallery } from "@/ui/ai/agents/gallery";
import { Screen } from "@/ui/app/screen";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Custom agents" };

export default async function AgentsPage() {
  const ctx = await requireShellContext();
  return (
    <>
      <PageChrome
        breadcrumbs={[
          {
            id: "ai-agents",
            title: "Custom agents",
            href: workspacePath(ctx.workspace.slug, "ai/agents"),
          },
        ]}
        meta={null}
      />
      <Screen>
        <AgentsGallery />
      </Screen>
    </>
  );
}
