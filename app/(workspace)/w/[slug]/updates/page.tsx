import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { workspaceActivity } from "@/server/db/queries/activity";
import { filterVisiblePageIds, visibleTeamspaceIds } from "@/server/permissions";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageLink } from "@/ui/app/page-link";
import { PageChrome } from "@/ui/app/shell";
import { Avatar } from "@/ui/avatar";
import { PageIcon } from "@/ui/page-icon";

export const metadata = { title: "All updates" };

const LABELS: Record<string, string> = {
  "page.created": "created",
  "page.renamed": "renamed",
  "page.moved": "moved",
  "page.archived": "moved to trash",
  "page.restored": "restored",
  "page.published": "published",
  "comment.created": "commented on",
  "database.schema_changed": "changed the schema of",
  "form.submitted": "submitted a response to",
  "version.restored": "restored a version of",
};

export default async function UpdatesPage() {
  const ctx = await requireShellContext();
  const activity = await workspaceActivity(ctx.workspace.id, 100);
  const [visible, teamspaces] = await Promise.all([
    filterVisiblePageIds(ctx.user, [
      ...new Set(activity.map((a: any) => a.page_id).filter(Boolean)),
    ]),
    visibleTeamspaceIds(ctx),
  ]);
  const teamspaceIds = new Set(teamspaces);
  const canSee = (a: any) =>
    a.page_id
      ? visible.has(a.page_id)
      : a.teamspace_id
        ? teamspaceIds.has(a.teamspace_id)
        : ctx.role !== "guest";

  return (
    <>
      <PageChrome
        breadcrumbs={[
          {
            id: "updates",
            title: "All updates",
            href: workspacePath(ctx.workspace.slug, "updates"),
          },
        ]}
        meta={null}
      />
      <div className="mx-auto w-full max-w-[760px] px-12 py-12">
        <h1 className="mb-6 text-[28px] font-bold">All updates</h1>
        <div className="flex flex-col">
          {activity.filter(canSee).map((a: any) => (
            <div key={a.id} className="flex gap-2.5 px-2 py-2.5">
              <Avatar
                name={a.global_name || a.username || "Easel"}
                src={a.avatar_url}
                userId={a.actor_id ?? "system"}
                size={24}
              />
              <span className="min-w-0 flex-1 text-[14px]">
                <span className="font-medium">{a.global_name || a.username || "Someone"}</span>{" "}
                {LABELS[a.kind] ?? a.kind}{" "}
                {a.page_id ? (
                  <PageLink
                    intent={{
                      id: a.page_id,
                      title: a.page_title ?? "",
                      icon: a.page_icon ? JSON.parse(a.page_icon) : null,
                    }}
                    className="inline-flex items-center gap-1 font-medium underline decoration-[var(--text-quaternary)]"
                  >
                    <PageIcon icon={a.page_icon ? JSON.parse(a.page_icon) : null} size={14} />
                    {a.page_title || "Untitled"}
                  </PageLink>
                ) : null}
              </span>
              <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                {relativeTime(a.created_at)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
