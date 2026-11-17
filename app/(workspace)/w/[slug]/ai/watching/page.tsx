import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { WatchingList } from "@/ui/ai/agent/hub-watching";
import { HubHeader } from "@/ui/ai/hub/kit";
import { AiHubScreen } from "@/ui/ai/hub/screen";
import { PageChrome } from "@/ui/app/shell";
import { Eye } from "@/ui/icons";

export const metadata = { title: "Watching" };

/** What Easel Agent is keeping an eye on for this person: their watchers, with Stop. */
export default async function WatchingPage() {
  const ctx = await requireShellContext();
  const hub = workspacePath(ctx.workspace.slug, "ai");
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "ai", title: "Easel Agent", href: hub },
          { id: "watching", title: "Watching", href: `${hub}/watching` },
        ]}
        meta={null}
      />
      <AiHubScreen>
        <HubHeader
          icon={<Eye size={36} className="text-[var(--text-secondary)]" />}
          title="Watching"
          description="What Easel Agent is keeping an eye on for you. Ask it to watch a page or a database and it will tell you when something worth knowing changes."
        />
        <WatchingList />
      </AiHubScreen>
    </>
  );
}
