import { workspacePath } from "@/lib/paths";
import { recentPages } from "@/server/db/queries/pages";
import { filterVisiblePageIds } from "@/server/permissions";
import { requireShellContext } from "@/server/tenancy/shell";
import { AgentHub } from "@/ui/ai/agent/hub";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Easel Agent" };

/**
 * The hub's Chat tab: a greeting, the prompt, suggestions drawn from this workspace and recent
 * conversations. `AgentHub` draws the hub's column itself, because once a chat starts it
 * becomes a full-page conversation with no tabs.
 */
export default async function AgentHubPage() {
  const ctx = await requireShellContext();
  const recent = ((await recentPages(ctx.user.id, 6, ctx.workspace.id)) ?? []) as {
    id: string;
    title: string | null;
    kind?: string;
  }[];
  const visible = await filterVisiblePageIds(
    ctx.user,
    recent.map((r) => r.id),
  );
  const name = (ctx.user.globalName || ctx.user.username || "").split(/\s+/)[0] ?? "";
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "ai", title: "Easel Agent", href: workspacePath(ctx.workspace.slug, "ai") },
        ]}
        meta={null}
      />
      <AgentHub
        firstName={name}
        recent={recent
          .filter((r) => visible.has(r.id) && r.title && r.kind !== "database")
          .slice(0, 3)
          .map((r) => ({ id: r.id, title: r.title as string }))}
      />
    </>
  );
}
