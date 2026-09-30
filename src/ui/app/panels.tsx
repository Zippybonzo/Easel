"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { inlineToPlain } from "@/lib/rich-text";
import { relativeTime } from "@/lib/time";
import type { CommentDTO } from "@/server/db/queries/comments";
import { Check, Clock, Loader2, MessageSquare, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { PageAnalyticsPanel } from "../analytics/panel";
import { Avatar } from "../avatar";
import { Button, iconButtonClass } from "../button";
import { EmptyState } from "../empty-state";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";

export type PanelKind = "comments" | "history" | "updates" | "analytics";

export function RightPanel({
  kind,
  pageId,
  onClose,
  mobile = false,
}: {
  kind: PanelKind;
  pageId: string;
  onClose: () => void;
  /** Phone layout: cover the page instead of sitting beside it. */
  mobile?: boolean;
}) {
  // Escape closes the panel when it is covering the page.
  useEffect(() => {
    if (!mobile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobile, onClose]);

  return (
    <aside
      className={cn(
        "flex flex-col bg-[var(--bg-primary)]",
        mobile
          ? "easel-drawer fixed inset-0 z-50"
          : "easel-slide-in h-full w-[var(--panel-width)] shrink-0 border-l border-[var(--border)]",
      )}
      style={
        mobile ? { paddingTop: "var(--safe-top)", paddingBottom: "var(--safe-bottom)" } : undefined
      }
      aria-label={kind}
      {...(mobile ? { role: "dialog", "aria-modal": true } : {})}
    >
      <div className="flex h-[var(--topbar-height)] shrink-0 items-center justify-between border-b border-[var(--border)] px-4">
        <h2 className="text-[14px] font-semibold capitalize">
          {kind === "history" ? "Page history" : kind === "analytics" ? "Page analytics" : kind}
        </h2>
        <button
          type="button"
          className={cn(iconButtonClass, "easel-tap-target")}
          onClick={onClose}
          aria-label="Close panel"
        >
          <X size={16} />
        </button>
      </div>
      <div className="easel-touch-scroll flex-1 overflow-y-auto easel-scroll">
        {kind === "comments" ? <CommentsPanel pageId={pageId} /> : null}
        {kind === "history" ? <HistoryPanel pageId={pageId} /> : null}
        {kind === "updates" ? <UpdatesPanel pageId={pageId} /> : null}
        {kind === "analytics" ? <PageAnalyticsPanel pageId={pageId} /> : null}
      </div>
    </aside>
  );
}

export function CommentsPanel({ pageId }: { pageId: string }) {
  const [comments, setComments] = useState<CommentDTO[] | null>(null);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [draft, setDraft] = useState("");
  const { toast } = useToast();

  const load = () =>
    apiGet<{ comments: CommentDTO[] }>(`/api/pages/${pageId}/comments`).then((r) =>
      setComments(r.comments),
    );

  useEffect(() => {
    load();
    const handler = () => load();
    window.addEventListener("easel:comments-changed", handler);
    return () => window.removeEventListener("easel:comments-changed", handler);
  }, [pageId]);

  if (!comments)
    return (
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );

  const threads = new Map<string, CommentDTO[]>();
  for (const c of comments) threads.set(c.threadId, [...(threads.get(c.threadId) ?? []), c]);
  const list = [...threads.values()].filter((t) => (filter === "open" ? !t[0]!.resolved : true));

  return (
    <div className="flex flex-col">
      <div className="flex gap-1 border-b border-[var(--border)] px-3 py-2">
        {(["open", "all"] as const).map((f) => (
          <button
            type="button"
            key={f}
            onClick={() => setFilter(f)}
            className={cn(
              "easel-hover h-7 rounded-[8px] px-2.5 text-[13px] font-medium capitalize",
              filter === f
                ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                : "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]",
            )}
          >
            {f}
          </button>
        ))}
      </div>

      {list.length ? (
        list.map((thread) => (
          <div
            key={thread[0]!.threadId}
            className="border-b border-[var(--border)] p-3 transition-colors duration-100 hover:bg-[var(--bg-sidebar)]"
          >
            {thread.map((c) => (
              <div key={c.id} className="mb-2 flex gap-2 last:mb-0">
                <Avatar
                  name={c.author?.name ?? "Unknown"}
                  src={c.author?.avatarUrl}
                  userId={c.authorId}
                  size={24}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1.5">
                    <span className="truncate text-[13px] font-medium">{c.author?.name}</span>
                    <span className="text-[11px] text-[var(--text-tertiary)]">
                      {relativeTime(c.createdAt)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-[14px]">{inlineToPlain(c.body)}</p>
                  {c.reactions.length ? (
                    <div className="mt-1 flex gap-1">
                      {c.reactions.map((r) => (
                        <button
                          type="button"
                          key={r.emoji}
                          className="easel-hover rounded-full bg-[var(--bg-hover)] px-2 py-0.5 text-[12px] hover:bg-[var(--bg-active)]"
                          onClick={async () => {
                            await apiPost(`/api/comments/${c.id}/reactions`, { emoji: r.emoji });
                            load();
                          }}
                        >
                          {r.emoji} {r.users.length}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
            <div className="mt-2 flex gap-2">
              <ReplyBox pageId={pageId} threadId={thread[0]!.threadId} onDone={load} />
              <Button
                size="xs"
                variant="subtle"
                onClick={async () => {
                  await apiPost(`/api/comments/${thread[0]!.threadId}/resolve`, {
                    pageId,
                    resolved: !thread[0]!.resolved,
                  });
                  load();
                  toast(thread[0]!.resolved ? "Thread reopened" : "Thread resolved");
                }}
              >
                <Check size={13} /> {thread[0]!.resolved ? "Reopen" : "Resolve"}
              </Button>
            </div>
          </div>
        ))
      ) : (
        <EmptyState
          compact
          icon={<MessageSquare size={18} />}
          title={filter === "open" ? "No open comments" : "No comments yet"}
          description="Select any text in the page to start a conversation about it."
        />
      )}

      <form
        className="border-t border-[var(--border)] p-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          await apiPost(`/api/pages/${pageId}/comments`, {
            body: [{ type: "text", text: draft, styles: {} }],
          });
          setDraft("");
          load();
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Add a comment…"
          className="h-8 w-full rounded-[8px] bg-[var(--bg-input)] px-2.5 text-[14px] shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)]"
        />
      </form>
    </div>
  );
}

function ReplyBox({
  pageId,
  threadId,
  onDone,
}: {
  pageId: string;
  threadId: string;
  onDone: () => void;
}) {
  const [value, setValue] = useState("");
  return (
    <form
      className="flex-1"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!value.trim()) return;
        await apiPost(`/api/pages/${pageId}/comments`, {
          threadId,
          body: [{ type: "text", text: value, styles: {} }],
        });
        setValue("");
        onDone();
      }}
    >
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Reply…"
        className="h-7 w-full rounded-[8px] bg-[var(--bg-input)] px-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)]"
      />
    </form>
  );
}

export function HistoryPanel({ pageId }: { pageId: string }) {
  const [groups, setGroups] = useState<{ day: string; versions: any[] }[] | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    apiGet<{ groups: any[] }>(`/api/pages/${pageId}/versions`).then((r) => setGroups(r.groups));
  }, [pageId]);

  if (!groups)
    return (
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    );

  if (!groups.length)
    return (
      <EmptyState
        compact
        icon={<RotateCcw size={18} />}
        title="No versions yet"
        description="Easel saves a version as you edit, so you can always come back."
      />
    );

  return (
    <div className="flex flex-col p-2">
      <Button
        size="sm"
        variant="subtle"
        className="mb-2 self-start"
        onClick={async () => {
          await apiPost(`/api/pages/${pageId}/versions`);
          const r = await apiGet<{ groups: any[] }>(`/api/pages/${pageId}/versions`);
          setGroups(r.groups);
          toast("Version saved");
        }}
      >
        Save a version now
      </Button>
      {groups.map((group) => (
        <div key={group.day} className="mb-3">
          <div className="px-2 pb-1 pt-1 text-[12px] font-medium text-[var(--text-tertiary)]">
            {new Date(group.day).toLocaleDateString("en-GB", {
              weekday: "long",
              day: "numeric",
              month: "long",
            })}
          </div>
          {group.versions.map((v) => (
            <div
              key={v.id}
              className="easel-hover group flex items-center gap-2 rounded-[8px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
            >
              <Avatar
                name={v.global_name || v.username || "System"}
                src={v.avatar_url}
                userId={v.created_by ?? "system"}
                size={22}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px]">
                  {new Date(v.created_at).toLocaleTimeString("en-GB", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
                <div className="truncate text-[11px] text-[var(--text-tertiary)]">
                  {v.global_name || v.username || "Automatic"} · {v.reason}
                </div>
              </div>
              <a
                className="easel-grip easel-hover rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent-bg)]"
                href={`/${pageId}?version=${v.id}`}
              >
                View
              </a>
              <button
                type="button"
                className="easel-grip easel-hover flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)]"
                aria-label="Restore this version"
                onClick={async () => {
                  setRestoring(v.id);
                  try {
                    await apiPost(`/api/pages/${pageId}/versions/${v.id}/restore`);
                    toast("Version restored");
                    location.reload();
                  } finally {
                    setRestoring(null);
                  }
                }}
              >
                {restoring === v.id ? (
                  <Loader2 size={13} className="easel-spin" />
                ) : (
                  <RotateCcw size={13} />
                )}
              </button>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function UpdatesPanel({ pageId }: { pageId: string }) {
  const [items, setItems] = useState<any[] | null>(null);

  useEffect(() => {
    apiGet<{ activity: any[]; propertyHistory: any[] }>(`/api/pages/${pageId}/activity`).then((r) =>
      setItems(
        [...r.activity, ...r.propertyHistory].sort((a, b) =>
          b.created_at.localeCompare(a.created_at),
        ),
      ),
    );
  }, [pageId]);

  if (!items)
    return (
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );

  if (!items.length)
    return (
      <EmptyState
        compact
        icon={<Clock size={18} />}
        title="No updates yet"
        description="Edits, comments and property changes show up here."
      />
    );

  return (
    <div className="flex flex-col p-2">
      {items.map((item) => (
        <div
          key={item.id}
          className="easel-hover flex gap-2 rounded-[8px] px-2 py-2 hover:bg-[var(--bg-hover)]"
        >
          <Avatar
            name={item.global_name || item.username || "System"}
            src={item.avatar_url}
            userId={item.actor_id ?? "system"}
            size={22}
          />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] leading-[18px] text-[var(--text-secondary)]">
              <span className="font-medium text-[var(--text-primary)]">
                {item.global_name || item.username || "Someone"}
              </span>{" "}
              {describe(item)}
            </p>
            <span className="text-[11px] text-[var(--text-tertiary)]">
              {relativeTime(item.created_at)}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

function describe(item: any): string {
  if (item.property_name) {
    const from = valueText(item.old_value_json);
    const to = valueText(item.new_value_json);
    return `changed ${item.property_name}${from ? ` from ${from}` : ""} to ${to || "empty"}`;
  }
  const map: Record<string, string> = {
    "page.created": "created this page",
    "page.renamed": "renamed this page",
    "page.moved": "moved this page",
    "page.archived": "moved this page to trash",
    "page.restored": "restored this page",
    "page.published": "published this page",
    "page.unpublished": "unpublished this page",
    "page.locked": "changed the page lock",
    "page.icon_changed": "changed the icon",
    "page.cover_changed": "changed the cover",
    "comment.created": "left a comment",
    "comment.resolved": "resolved a comment",
    "database.schema_changed": "changed the database schema",
    "view.created": "added a view",
    "view.changed": "updated a view",
    "view.deleted": "deleted a view",
    "version.restored": "restored an earlier version",
    "form.submitted": "submitted a form response",
  };
  return map[item.kind] ?? item.kind;
}

function valueText(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  const value = typeof raw === "string" ? safeParse(raw) : raw;
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "object") return inlineToPlain(value);
  return String(value);
}

const safeParse = (raw: string) => {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};
