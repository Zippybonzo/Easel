import { relativeTime } from "@/lib/time";
import { getAuth } from "@/server/auth/current-user";
import { workspaceActivity } from "@/server/db/queries/activity";
import { filterVisiblePageIds } from "@/server/permissions";
import { PageChrome } from "@/ui/app/shell";
import { Avatar } from "@/ui/avatar";
import { PageIcon } from "@/ui/page-icon";
import Link from "next/link";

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
  const auth = await getAuth();
  if (!auth) return null;
  const activity = await workspaceActivity(100);
  const visible = await filterVisiblePageIds(
    auth.user,
    activity.map((a: any) => a.page_id).filter(Boolean),
  );

  return (
    <>
      <PageChrome breadcrumbs={[{ id: "updates", title: "All updates" }]} meta={null} />
      <div className="mx-auto w-full max-w-[760px] px-12 py-12">
        <h1 className="mb-6 text-[28px] font-bold">All updates</h1>
        <div className="flex flex-col">
          {activity
            .filter((a: any) => !a.page_id || visible.has(a.page_id))
            .map((a: any) => (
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
                    <Link
                      href={`/${a.page_id}`}
                      className="inline-flex items-center gap-1 font-medium underline decoration-[var(--text-quaternary)]"
                    >
                      <PageIcon icon={a.page_icon ? JSON.parse(a.page_icon) : null} size={14} />
                      {a.page_title || "Untitled"}
                    </Link>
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
