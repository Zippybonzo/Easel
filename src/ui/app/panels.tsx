"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { inlineToPlain } from "@/lib/rich-text";
import { relativeTime } from "@/lib/time";
import { Check, Clock, Loader2, MessageSquare, RotateCcw, X } from "@/ui/icons";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Avatar } from "../avatar";
import { Button, iconButtonClass } from "../button";
import { CommentsPanel } from "../comments/comments-panel";
import { EmptyState } from "../empty-state";
import { ErrorBoundary } from "../error-boundary";
import { PanelError } from "../panel-error";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";

const PageAnalyticsPanel = dynamic(
  () => import("../analytics/panel").then((m) => m.PageAnalyticsPanel),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    ),
  },
);

export type PanelKind = "comments" | "history" | "updates" | "analytics";

const PANEL_TITLES: Record<PanelKind, string> = {
  comments: "Comments",
  history: "Page history",
  updates: "Updates",
  analytics: "Page analytics",
};

export function RightPanel({
  kind,
  pageId,
  onClose,
  closing = false,
  mobile = false,
}: {
  kind: PanelKind;
  pageId: string;
  onClose: () => void;
  /** Plays the exit animation while the shell keeps the panel mounted. */
  closing?: boolean;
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

  const state = closing ? "closed" : "open";

  return (
    <aside
      className={cn(
        "flex flex-col bg-[var(--bg-primary)]",
        mobile
          ? "easel-drawer fixed inset-0 z-50"
          : "easel-panel-slot h-full border-l border-[var(--border)]",
      )}
      data-state={state}
      style={
        mobile ? { paddingTop: "var(--safe-top)", paddingBottom: "var(--safe-bottom)" } : undefined
      }
      aria-label={kind}
      {...(mobile ? { role: "dialog", "aria-modal": true } : {})}
    >
      <div className="flex h-[var(--topbar-height)] shrink-0 items-center justify-between border-b border-[var(--border)] px-4 md:w-[calc(var(--panel-width)-1px)]">
        <h2 className="text-[14px] font-semibold">{PANEL_TITLES[kind]}</h2>
        <button
          type="button"
          className={cn(iconButtonClass, "easel-tap-target")}
          onClick={onClose}
          aria-label="Close panel"
        >
          <X size={16} />
        </button>
      </div>
      <div className="easel-touch-scroll flex-1 overflow-y-auto easel-scroll md:w-[calc(var(--panel-width)-1px)]">
        <ErrorBoundary
          label={PANEL_TITLES[kind]}
          resetKey={`${kind}:${pageId}`}
          fallback={({ reset }) => (
            <PanelError title={`${PANEL_TITLES[kind]} failed to load`} onRetry={reset} />
          )}
        >
          {kind === "comments" ? <CommentsPanel key={pageId} pageId={pageId} /> : null}
          {kind === "history" ? <HistoryPanel key={pageId} pageId={pageId} /> : null}
          {kind === "updates" ? <UpdatesPanel key={pageId} pageId={pageId} /> : null}
          {kind === "analytics" ? <PageAnalyticsPanel key={pageId} pageId={pageId} /> : null}
        </ErrorBoundary>
      </div>
    </aside>
  );
}

export function HistoryPanel({ pageId }: { pageId: string }) {
  const [groups, setGroups] = useState<{ day: string; versions: any[] }[] | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { toast } = useToast();

  useEffect(() => {
    let live = true;
    setFailed(false);
    setGroups(null);
    apiGet<{ groups: any[] }>(`/api/pages/${pageId}/versions`)
      .then((r) => live && setGroups(r.groups))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [pageId, attempt]);

  if (failed)
    return (
      <PanelError title="Could not load page history" onRetry={() => setAttempt((n) => n + 1)} />
    );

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
          try {
            await apiPost(`/api/pages/${pageId}/versions`);
            const r = await apiGet<{ groups: any[] }>(`/api/pages/${pageId}/versions`);
            setGroups(r.groups);
            toast("Version saved");
          } catch (error) {
            toast(
              error instanceof Error && error.message ? error.message : "Could not save a version",
              {
                tone: "error",
              },
            );
          }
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
              className="easel-hover group flex items-center gap-2 rounded-[10px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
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
                className="easel-grip easel-hover rounded-[8px] px-1.5 py-0.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent-bg)]"
                href={`/${pageId}?version=${v.id}`}
              >
                View
              </a>
              <button
                type="button"
                className="easel-grip easel-hover flex h-6 w-6 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)]"
                aria-label="Restore this version"
                onClick={async () => {
                  setRestoring(v.id);
                  try {
                    await apiPost(`/api/pages/${pageId}/versions/${v.id}/restore`);
                    toast("Version restored");
                    location.reload();
                  } catch (error) {
                    toast(
                      error instanceof Error && error.message
                        ? error.message
                        : "Could not restore this version",
                      { tone: "error" },
                    );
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
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(false);
    setItems(null);
    apiGet<{ activity: any[]; propertyHistory: any[] }>(`/api/pages/${pageId}/activity`)
      .then(
        (r) =>
          live &&
          setItems(
            [...r.activity, ...r.propertyHistory].sort((a, b) =>
              b.created_at.localeCompare(a.created_at),
            ),
          ),
      )
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [pageId, attempt]);

  if (failed)
    return <PanelError title="Could not load updates" onRetry={() => setAttempt((n) => n + 1)} />;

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
          className="easel-hover flex gap-2 rounded-[10px] px-2 py-2 hover:bg-[var(--bg-hover)]"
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
