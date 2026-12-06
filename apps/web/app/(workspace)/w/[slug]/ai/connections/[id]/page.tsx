import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { ConnectionDetail } from "@/ui/ai/connections/detail";
import { AiHubScreen } from "@/ui/ai/hub/screen";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Connected tool" };

export default async function ConnectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireShellContext();
  const base = workspacePath(ctx.workspace.slug, "ai/connections");
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "ai-connections", title: "Connected tools", href: base },
          { id: `ai-connection-${id}`, title: "Connection", href: `${base}/${id}` },
        ]}
        meta={null}
      />
      <AiHubScreen>
        <ConnectionDetail id={id} />
      </AiHubScreen>
    </>
  );
}
