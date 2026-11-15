"use client";

import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { Copy, ExternalLink, Eye, Globe } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useState } from "react";
import {
  ACCESS_LABELS,
  type AppAccess,
  type AppDTO,
  type AppPermission,
  type AppRowScope,
  type AppSettings,
  PERMISSION_LABELS,
  ROW_SCOPE_LABELS,
} from "../../apps";
import { baseDelete, basePatch, basePost } from "../api";
import { useBase } from "../context";

const label = "mb-1 block text-[12px] font-medium text-[var(--text-secondary)]";
const box = "h-8 w-full shadow-[inset_0_0_0_1px_var(--border)]";

const options = <T extends string>(labels: Record<T, { label: string }>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value].label }));

export function appStatus(app: AppDTO): { text: string; tone: "off" | "live" | "changed" } {
  if (!app.publishedAt) return { text: "Not published", tone: "off" };
  if (app.dirty) return { text: "Unpublished changes", tone: "changed" };
  return { text: "Published", tone: "live" };
}

export function StatusDot({ tone }: { tone: "off" | "live" | "changed" }) {
  return (
    <span
      aria-hidden
      className="h-2 w-2 shrink-0 rounded-full"
      style={{
        background:
          tone === "live"
            ? "var(--color-text-green)"
            : tone === "changed"
              ? "var(--color-text-orange)"
              : "var(--text-quaternary)",
      }}
    />
  );
}

/**
 * Publishing and sharing an app: whether it is live, its link, who can open it and what they
 * may do. Editing pages never touches the live app; this is the only place that does.
 */
export function PublishControl({
  app,
  pageId,
  onChange,
  beforePublish,
}: {
  app: AppDTO;
  /** The page the preview opens on. */
  pageId: string | null;
  onChange: (app: AppDTO) => void;
  /** Saves edits still waiting, so what is published is what is on screen. */
  beforePublish: () => Promise<void>;
}) {
  const { baseId, canManage } = useBase();
  const { toast } = useToast();
  const [busy, setBusy] = useState<"publish" | "unpublish" | null>(null);
  const status = appStatus(app);
  const url = typeof window === "undefined" ? app.url : `${window.location.origin}/a/${app.token}`;
  const previewUrl = `/a/${app.token}${pageId ? `/${pageId}` : ""}?preview=1`;
  const fail = (e: unknown) =>
    toast((e as Error).message || "That did not work", { tone: "error" });

  const publish = async () => {
    setBusy("publish");
    try {
      await beforePublish();
      const res = await basePost<{ app: AppDTO }>(`/api/bases/${baseId}/apps/${app.id}/publish`);
      onChange(res.app);
      toast(app.publishedAt ? "Changes published" : "App published", { tone: "success" });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const unpublish = async () => {
    setBusy("unpublish");
    try {
      const res = await baseDelete<{ app: AppDTO }>(`/api/bases/${baseId}/apps/${app.id}/publish`);
      onChange(res.app);
      toast("App unpublished. Its link no longer opens.");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const setSettings = async (patch: Partial<AppSettings>) => {
    onChange({ ...app, settings: { ...app.settings, ...patch } });
    try {
      const res = await basePatch<{ app: AppDTO }>(`/api/bases/${baseId}/apps/${app.id}`, {
        settings: patch,
      });
      onChange(res.app);
    } catch (e) {
      onChange(app);
      fail(e);
    }
  };

  return (
    <>
      <Tooltip label="Open the draft in a new tab">
        <Button size="sm" variant="subtle" asChild>
          <a href={previewUrl} target="_blank" rel="noreferrer noopener">
            <Eye size={14} aria-hidden /> <span className="max-sm:sr-only">Preview</span>
          </a>
        </Button>
      </Tooltip>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            size="sm"
            variant={status.tone === "live" ? "outline" : "primary"}
            className="data-[state=open]:brightness-95"
          >
            {status.tone === "live" ? <StatusDot tone="live" /> : <Globe size={14} aria-hidden />}
            {status.tone === "off"
              ? "Publish"
              : status.tone === "changed"
                ? "Publish changes"
                : "Published"}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[360px] p-4">
          <div className="flex items-center gap-2">
            <StatusDot tone={status.tone} />
            <span className="text-[14px] font-medium">{status.text}</span>
            {app.publishedAt ? (
              <span className="ml-auto text-[12px] text-[var(--text-tertiary)]">
                Published {relativeTime(app.publishedAt)}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {status.tone === "off"
              ? "Publishing gives this app its own address. People who open it see its pages, never the base behind them."
              : status.tone === "changed"
                ? "Visitors still see the app as it was last published. Publish to show them your changes."
                : "Visitors see the app exactly as it is here. Edits stay private until you publish again."}
          </p>
          {app.publishedAt ? (
            <div className="mt-3 flex gap-1">
              <Input
                readOnly
                value={url}
                aria-label="App link"
                className="h-8 text-[13px]"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Tooltip label="Copy link">
                <Button
                  size="icon"
                  variant="subtle"
                  className="h-8 w-8"
                  aria-label="Copy link"
                  onClick={() =>
                    navigator.clipboard.writeText(url).then(
                      () => toast("Link copied"),
                      () => toast("Could not copy the link", { tone: "error" }),
                    )
                  }
                >
                  <Copy size={15} aria-hidden />
                </Button>
              </Tooltip>
              <Tooltip label="Open the app in a new tab">
                <Button size="icon" variant="subtle" className="h-8 w-8" asChild>
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer noopener"
                    aria-label="Open the app in a new tab"
                  >
                    <ExternalLink size={15} aria-hidden />
                  </a>
                </Button>
              </Tooltip>
            </div>
          ) : null}
          <div className="mt-4 flex flex-col gap-3">
            <label>
              <span className={label}>Who can open it</span>
              <Select
                value={app.settings.access}
                disabled={!canManage}
                onValueChange={(v) => void setSettings({ access: v as AppAccess })}
                options={options(ACCESS_LABELS)}
                className={box}
              />
              <span className="mt-1 block text-[12px] text-[var(--text-tertiary)]">
                {ACCESS_LABELS[app.settings.access].hint}
              </span>
            </label>
            <label>
              <span className={label}>What they can do</span>
              <Select
                value={app.settings.permission}
                disabled={!canManage}
                onValueChange={(v) => void setSettings({ permission: v as AppPermission })}
                options={options(PERMISSION_LABELS)}
                className={box}
              />
              <span className="mt-1 block text-[12px] text-[var(--text-tertiary)]">
                {PERMISSION_LABELS[app.settings.permission].hint}
              </span>
            </label>
            <label>
              <span className={label}>Which records they see</span>
              <Select
                value={app.settings.rowScope}
                disabled={!canManage}
                onValueChange={(v) => void setSettings({ rowScope: v as AppRowScope })}
                options={options(ROW_SCOPE_LABELS)}
                className={box}
              />
              <span className="mt-1 block text-[12px] text-[var(--text-tertiary)]">
                {app.settings.rowScope === "own" && app.settings.access === "link"
                  ? "People are asked to sign in, so the app knows which records are theirs"
                  : ROW_SCOPE_LABELS[app.settings.rowScope].hint}
              </span>
            </label>
          </div>
          {app.settings.access === "link" && app.settings.permission !== "view" ? (
            <p className="mt-3 rounded-[8px] bg-[var(--color-bg-orange)] px-2.5 py-2 text-[12px] leading-4 [text-wrap:pretty]">
              {app.settings.permission === "edit"
                ? "Anyone who has the link can add, change and delete records through this app, without signing in."
                : "Anyone who has the link can add records through this app, without signing in."}
            </p>
          ) : null}
          <p className="mt-3 text-[12px] leading-4 text-[var(--text-tertiary)] [text-wrap:pretty]">
            Access changes apply straight away. Changes to pages wait for Publish.
          </p>
          {canManage ? (
            <div className="mt-4 flex items-center gap-2">
              {app.publishedAt ? (
                <Button
                  variant="subtle"
                  loading={busy === "unpublish"}
                  disabled={busy !== null}
                  onClick={() => void unpublish()}
                >
                  Unpublish
                </Button>
              ) : null}
              <Button
                variant="primary"
                className="ml-auto"
                loading={busy === "publish"}
                disabled={busy !== null || status.tone === "live"}
                onClick={() => void publish()}
              >
                {status.tone === "off"
                  ? "Publish app"
                  : status.tone === "changed"
                    ? "Publish changes"
                    : "Up to date"}
              </Button>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
    </>
  );
}
