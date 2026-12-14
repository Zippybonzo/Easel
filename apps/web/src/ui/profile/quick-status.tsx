"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPut } from "@/lib/fetcher";
import {
  AVAILABILITIES,
  AVAILABILITY_LABEL,
  type Availability,
  type MyProfile,
  type PersonStatus,
  STATUS_PRESETS,
  type StatusClear,
  clearAt,
  liveStatus,
  untilLabel,
} from "@/lib/profile";
import { useWorkspace } from "@/ui/app/providers";
import { useOptionalChat } from "@/ui/chat/store";
import { Check, Pencil, SmilePlus, X } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useState } from "react";
import { PRESENCE_LABEL, StatusLine, presenceTone } from "./bits";
import { openStatusDialog } from "./status-dialog";

const DOT: Record<Availability, string> = { auto: "is-online", busy: "is-busy", away: "is-away" };

/**
 * Your status, one click from anywhere: a small button in the sidebar that shows how you appear
 * (emoji and presence dot) and opens a quick menu to flip availability, pick a suggested status
 * or clear it. "Custom status…" opens the full dialog. Everything saves the moment you choose.
 */
export function QuickStatus() {
  const { user } = useWorkspace();
  const chat = useOptionalChat();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [fetched, setFetched] = useState<PersonStatus | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  // Chat already knows your status when it's on; otherwise ask once, when the menu first opens.
  useEffect(() => {
    if (!open || chat?.people[user.id]?.status !== undefined || fetched !== undefined) return;
    let live = true;
    apiGet<MyProfile>("/api/me/profile")
      .then((res) => live && setFetched(res.status))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, chat, user.id, fetched]);

  const raw = chat?.people[user.id]?.status ?? fetched ?? null;
  const live = raw ? liveStatus(raw) : null;
  const mode: Availability = live?.mode === "busy" || live?.mode === "away" ? live.mode : "auto";
  const tone = presenceTone(true, live);
  const hasStatus = !!live && !!(live.emoji || live.text);

  const remember = (status: PersonStatus | null) => {
    setFetched(status);
    const me = chat?.people[user.id];
    if (me) chat?.learn({ people: { [user.id]: { ...me, status } } });
  };

  const put = async (body: {
    emoji: string | null;
    text: string | null;
    expiresAt: string | null;
    mode: Availability;
  }) => {
    setSaving(true);
    try {
      const res = await apiPut<{ status: PersonStatus | null }>("/api/me/status", body);
      remember(res.status);
      return true;
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t update your status", { tone: "error" });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const setMode = (next: Availability) => {
    if (next === mode) return;
    void put({
      emoji: live?.emoji ?? null,
      text: live?.text ?? null,
      expiresAt: live?.until ?? null,
      mode: next,
    });
  };

  const applyPreset = async (p: { emoji: string; text: string; clear: StatusClear }) => {
    if (await put({ emoji: p.emoji, text: p.text, expiresAt: clearAt(p.clear), mode })) {
      setOpen(false);
    }
  };

  const clear = async () => {
    setSaving(true);
    try {
      // Keep a chosen availability; only the words go.
      if (mode !== "auto") {
        const res = await apiPut<{ status: PersonStatus | null }>("/api/me/status", {
          emoji: null,
          text: null,
          expiresAt: null,
          mode,
        });
        remember(res.status);
      } else {
        await apiDelete("/api/me/status");
        remember(null);
      }
      setOpen(false);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t clear your status", { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const label = hasStatus
    ? `Your status: ${[live?.emoji, live?.text].filter(Boolean).join(" ")}`
    : `Set your status (${PRESENCE_LABEL[tone]})`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip label={hasStatus ? "Change your status" : "Set a status"}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn("easel-quick-status", open && "is-open")}
            aria-label={label}
          >
            {live?.emoji ? (
              <span key={live.emoji} className="easel-quick-status-emoji">
                {live.emoji}
              </span>
            ) : (
              <SmilePlus size={16} />
            )}
            <span className={cn("easel-quick-status-dot", `is-${tone}`)} aria-hidden />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="start" side="top" className="w-[272px] p-1.5">
        <div className="px-2 pb-1.5 pt-1">
          {hasStatus ? (
            <div className="flex items-center gap-2">
              <StatusLine status={live} className="min-w-0 flex-1 text-[14px]" />
              <button
                type="button"
                className="easel-quick-status-clear"
                aria-label="Clear status"
                disabled={saving}
                onClick={() => void clear()}
              >
                <X size={13} />
              </button>
            </div>
          ) : (
            <div className="text-[13px] text-[var(--text-secondary)]">No status set</div>
          )}
          {live?.until ? (
            <div className="mt-0.5 text-[12px] text-[var(--text-tertiary)]">
              {untilLabel(live.until)}
            </div>
          ) : null}
        </div>
        <div className="easel-segmented mx-1 mb-1.5" role="radiogroup" aria-label="Show me as">
          {AVAILABILITIES.map((a) => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={mode === a}
              disabled={saving}
              className={cn("easel-segmented-item", mode === a && "is-active")}
              onClick={() => setMode(a)}
            >
              <span className={cn("easel-status-swatch", DOT[a])} aria-hidden />
              {AVAILABILITY_LABEL[a]}
            </button>
          ))}
        </div>
        <div className="border-t border-[var(--border)] pt-1">
          {STATUS_PRESETS.map((p) => {
            const current = live?.text === p.text && live?.emoji === p.emoji;
            return (
              <button
                key={p.text}
                type="button"
                className="easel-quick-status-row"
                disabled={saving}
                onClick={() => void applyPreset(p)}
              >
                <span aria-hidden className="w-5 text-center text-[15px]">
                  {p.emoji}
                </span>
                <span className="min-w-0 flex-1 truncate text-left">{p.text}</span>
                {current ? <Check size={14} className="text-[var(--accent)]" /> : null}
              </button>
            );
          })}
        </div>
        <div className="mt-1 border-t border-[var(--border)] pt-1">
          <button
            type="button"
            className="easel-quick-status-row"
            onClick={() => {
              setOpen(false);
              openStatusDialog();
            }}
          >
            <Pencil size={14} className="w-5 text-[var(--text-tertiary)]" />
            <span className="flex-1 text-left">Custom status…</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
