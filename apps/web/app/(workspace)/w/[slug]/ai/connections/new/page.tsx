import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { ConnectionSetup } from "@/ui/ai/connections/setup";
import { AiHubScreen } from "@/ui/ai/hub/screen";
import { PageChrome } from "@/ui/app/shell";
import { Suspense } from "react";

export const metadata = { title: "Connect a tool" };

export default async function NewConnectionPage() {
  const ctx = await requireShellContext();
  const base = workspacePath(ctx.workspace.slug, "ai/connections");
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "ai-connections", title: "Connected tools", href: base },
          { id: "ai-connections-new", title: "Connect a tool", href: `${base}/new` },
        ]}
        meta={null}
      />
      <AiHubScreen>
        <Suspense>
          <ConnectionSetup />
        </Suspense>
      </AiHubScreen>
    </>
  );
}
