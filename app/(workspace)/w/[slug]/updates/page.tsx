import { activityTemplate } from "@/lib/activity-labels";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { workspaceActivity } from "@/server/db/queries/activity";
import { filterVisiblePageIds, visibleTeamspaceIds } from "@/server/permissions";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageLink } from "@/ui/app/page-link";
import { Screen, ScreenHeader } from "@/ui/app/screen";
import { PageChrome } from "@/ui/app/shell";
import { Avatar } from "@/ui/avatar";
import { EmptyState } from "@/ui/empty-state";
import { Clock } from "@/ui/icons";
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

  // The same person doing the same thing to the same page several times in a row is one line
  // with a count, so a burst of edits does not push everything else off the screen.
  type Row = { entry: any; count: number };
  const groups: [string, Row[]][] = [];
  for (const a of activity.filter(canSee)) {
    const label = dayLabel(a.created_at);
    let group = groups[groups.length - 1];
    if (!group || group[0] !== label) {
      group = [label, []];
      groups.push(group);
    }
    const previous = group[1][group[1].length - 1];
    if (
      previous &&
      previous.entry.kind === a.kind &&
      previous.entry.actor_id === a.actor_id &&
      previous.entry.page_id === a.page_id &&
      previous.entry.teamspace_id === a.teamspace_id
    )
      previous.count += 1;
    else group[1].push({ entry: a, count: 1 });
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
      <Screen>
        <ScreenHeader
          title="All updates"
          description="Everything that changed in this workspace."
        />
        {groups.length ? (
          groups.map(([label, rows]) => (
            <section key={label} className="mb-6">
              <h2 className="mb-1 px-2 text-[12px] font-medium text-[var(--text-tertiary)]">
                {label}
              </h2>
              <ul className="flex flex-col">
                {rows.map(({ entry: a, count }) => {
                  const template = activityTemplate(a.kind);
                  const [before, after] = template.split("{page}");
                  const icon = a.page_icon ? JSON.parse(a.page_icon) : null;
                  return (
                    <li key={a.id} className="flex items-start gap-2.5 px-2 py-1.5">
                      <span className="flex h-6 shrink-0 items-center">
                        <Avatar
                          name={a.global_name || a.username || "Easel"}
                          src={a.avatar_url}
                          userId={a.actor_id ?? "system"}
                          size={22}
                        />
                      </span>
                      <span className="min-w-0 flex-1 text-[14px] leading-6 text-[var(--text-secondary)] [overflow-wrap:anywhere]">
                        <span className="font-medium text-[var(--text-primary)]">
                          {a.global_name || a.username || "Someone"}
                        </span>{" "}
                        {before}
                        {!template.includes("{page}") ? null : a.page_id ? (
                          <PageLink
                            intent={{ id: a.page_id, title: a.page_title ?? "", icon }}
                            className="inline-flex max-w-full items-center gap-1 align-bottom font-medium text-[var(--text-primary)] underline decoration-transparent underline-offset-2 transition-colors hover:decoration-[var(--border-strong)]"
                          >
                            <PageIcon icon={icon} size={14} />
                            <span className="truncate">{a.page_title || "Untitled"}</span>
                          </PageLink>
                        ) : (
                          "a page"
                        )}
                        {after}
                        {count > 1 ? (
                          <span className="ml-1.5 whitespace-nowrap text-[12px] tabular-nums text-[var(--text-tertiary)]">
                            {count} times
                          </span>
                        ) : null}
                      </span>
                      <time
                        dateTime={a.created_at}
                        title={new Date(a.created_at).toLocaleString("en-GB", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                        className="shrink-0 whitespace-nowrap text-[12px] leading-6 tabular-nums text-[var(--text-tertiary)]"
                      >
                        {relativeTime(a.created_at)}
                      </time>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        ) : (
          <EmptyState
            icon={<Clock size={18} />}
            title="No updates yet"
            description="Edits, new pages and changes to teamspaces show up here as they happen."
          />
        )}
      </Screen>
    </>
  );
}
