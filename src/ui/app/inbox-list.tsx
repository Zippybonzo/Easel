"use client";

import { apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { Inbox } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Avatar } from "../avatar";
import { Button } from "../button";
import { EmptyState } from "../empty-state";
import { PageIcon } from "../page-icon";
import { useWorkspace } from "./providers";

const LABELS: Record<string, string> = {
  mention: "mentioned you",
  comment_reply: "replied to your comment",
  assigned: "assigned you",
  page_shared: "shared a page with you",
  access_request: "asked for access",
  access_granted: "granted you access",
  form_submission: "submitted a form response",
  date_reminder: "Reminder",
  teamspace_invite: "invited you to a teamspace",
  export_ready: "Your export is ready",
  verification_expired: "Page verification expired",
  automation: "Automation",
};

export function InboxList({ notifications }: { notifications: any[] }) {
  const { setUnreadCount, workspace } = useWorkspace();
  const [items, setItems] = useState(notifications);
  const [tab, setTab] = useState<"unread" | "all">("unread");
  const shown = tab === "unread" ? items.filter((n) => !n.read_at) : items;

  return (
    <div>
      <div className="mb-3 flex items-center gap-1">
        {(["unread", "all"] as const).map((t) => (
          <button
            type="button"
            key={t}
            onClick={() => setTab(t)}
            className={`easel-hover h-7 rounded-[10px] px-2.5 text-[14px] font-medium capitalize ${
              tab === t ? "bg-[var(--bg-hover)] font-medium" : "text-[var(--text-secondary)]"
            }`}
          >
            {t}
          </button>
        ))}
        <Button
          size="sm"
          variant="subtle"
          className="ml-auto"
          onClick={async () => {
            await apiPost("/api/notifications/read", {});
            setItems((prev) => prev.map((n) => ({ ...n, read_at: new Date().toISOString() })));
            setUnreadCount(0);
          }}
        >
          Mark all as read
        </Button>
      </div>

      {shown.length ? (
        shown.map((n) => (
          <Link
            key={n.id}
            href={n.page_id ? `/${n.page_id}` : workspacePath(workspace.slug)}
            onClick={async () => {
              if (!n.read_at) {
                await apiPost("/api/notifications/read", { ids: [n.id] });
                setItems((prev) =>
                  prev.map((x) =>
                    x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x,
                  ),
                );
              }
            }}
            className={`easel-hover flex gap-2.5 rounded-[10px] px-2 py-2.5 hover:bg-[var(--bg-hover)] ${
              n.read_at ? "" : "bg-[var(--accent-bg)]"
            }`}
          >
            <Avatar
              name={n.global_name || n.username || "Easel"}
              src={n.avatar_url}
              userId={n.actor_id ?? "system"}
              size={26}
            />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px]">
                <span className="font-medium">{n.global_name || n.username || "Easel"}</span>{" "}
                {LABELS[n.kind] ?? n.kind}
              </span>
              {n.page_title ? (
                <span className="mt-0.5 flex items-center gap-1 text-[13px] text-[var(--text-secondary)]">
                  <PageIcon icon={n.page_icon ? JSON.parse(n.page_icon) : null} size={14} />
                  {n.page_title}
                </span>
              ) : null}
              {(() => {
                const payload =
                  typeof n.payload_json === "string" ? JSON.parse(n.payload_json) : n.payload_json;
                return payload?.snippet ? (
                  <span className="mt-0.5 block truncate text-[13px] text-[var(--text-tertiary)]">
                    {payload.snippet}
                  </span>
                ) : null;
              })()}
            </span>
            <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
              {relativeTime(n.created_at)}
            </span>
          </Link>
        ))
      ) : (
        <EmptyState
          icon={<Inbox size={18} />}
          title={tab === "unread" ? "You are all caught up" : "No notifications yet"}
          description="Mentions, comment replies and access requests land here."
        />
      )}
    </div>
  );
}
