import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { SkillsScreen } from "@/ui/ai/agent/skills";
import { AiHubScreen } from "@/ui/ai/hub/screen";
import { PageChrome } from "@/ui/app/shell";
import { Suspense } from "react";

export const metadata = { title: "Skills" };

export default async function SkillsPage() {
  const ctx = await requireShellContext();
  const hub = workspacePath(ctx.workspace.slug, "ai");
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "ai", title: "Easel Agent", href: hub },
          { id: "skills", title: "Skills", href: `${hub}/skills` },
        ]}
        meta={null}
      />
      <AiHubScreen>
        <Suspense fallback={null}>
          <SkillsScreen />
        </Suspense>
      </AiHubScreen>
    </>
  );
}
