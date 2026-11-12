import { activityTemplate } from "@/lib/activity-labels";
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

const dayLabel = (iso: string, now = new Date()) => {
  const day = new Date(iso);
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(day)) / 86_400_000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "Previous 7 days";
  return "Earlier";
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

  const groups: [string, any[]][] = [];
  for (const a of activity.filter(canSee)) {
    const label = dayLabel(a.created_at);
    const last = groups[groups.length - 1];
    if (last && last[0] === label) last[1].push(a);
    else groups.push([label, [a]]);
  }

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
      <div className="mx-auto w-full max-w-[760px] px-4 py-8 sm:px-12 sm:py-12">
        <h1 className="mb-6 text-[28px] font-bold">All updates</h1>
        {groups.length ? (
          groups.map(([label, rows]) => (
            <section key={label} className="mb-5">
              <h2 className="mb-1 px-2 text-[12px] font-medium text-[var(--text-tertiary)]">
                {label}
              </h2>
              <div className="flex flex-col">
                {rows.map((a) => {
                  const template = activityTemplate(a.kind);
                  const [before, after] = template.split("{page}");
                  return (
                    <div key={a.id} className="flex items-baseline gap-2.5 px-2 py-2">
                      <span className="self-center">
                        <Avatar
                          name={a.global_name || a.username || "Easel"}
                          src={a.avatar_url}
                          userId={a.actor_id ?? "system"}
                          size={24}
                        />
                      </span>
                      <span className="min-w-0 flex-1 text-[14px] leading-6">
                        <span className="font-medium">
                          {a.global_name || a.username || "Someone"}
                        </span>{" "}
                        {before}
                        {!template.includes("{page}") ? null : a.page_id ? (
                          <PageLink
                            intent={{
                              id: a.page_id,
                              title: a.page_title ?? "",
                              icon: a.page_icon ? JSON.parse(a.page_icon) : null,
                            }}
                            className="inline-flex items-center gap-1 align-bottom font-medium hover:underline"
                          >
                            <PageIcon
                              icon={a.page_icon ? JSON.parse(a.page_icon) : null}
                              size={14}
                            />
                            {a.page_title || "Untitled"}
                          </PageLink>
                        ) : (
                          "a page"
                        )}
                        {after}
                      </span>
                      <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                        {relativeTime(a.created_at)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          ))
        ) : (
          <p className="px-2 text-[14px] text-[var(--text-tertiary)]">No updates yet.</p>
        )}
      </div>
    </>
  );
}
