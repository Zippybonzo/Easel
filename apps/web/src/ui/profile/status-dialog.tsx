"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPut } from "@/lib/fetcher";
import {
  AVAILABILITIES,
  AVAILABILITY_LABEL,
  type Availability,
  type MyProfile,
  type PersonStatus,
  STATUS_CLEAR_LABEL,
  STATUS_PRESETS,
  STATUS_TEXT_MAX,
  type StatusClear,
  clearAt,
  liveStatus,
  untilLabel,
} from "@/lib/profile";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { useOptionalChat } from "@/ui/chat/store";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { IconPicker } from "@/ui/emoji-picker";
import { SmilePlus, X } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { useEffect, useRef, useState } from "react";

const EVENT = "easel:status-dialog";

/** Opens the status dialog from anywhere (the account menu, a profile card, settings). */
export function openStatusDialog(): void {
  window.dispatchEvent(new Event(EVENT));
}

/** Mounted once in the app shell; listens for `openStatusDialog`. */
export function StatusDialogHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return <StatusDialog open={open} onOpenChange={setOpen} />;
}

type ClearChoice = StatusClear | "keep";

const DOT_TONE: Record<Availability, string> = {
  auto: "is-online",
  busy: "is-busy",
  away: "is-away",
};

export function StatusDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { user } = useWorkspace();
  const chat = useOptionalChat();
  const { toast } = useToast();
  const [current, setCurrent] = useState<PersonStatus | null>(null);
  const [emoji, setEmoji] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [clear, setClear] = useState<ClearChoice>("never");
  const [mode, setMode] = useState<Availability>("auto");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const touched = useRef(false);

  // Each time it opens it starts from the status you have now: what chat already knows at once,
  // then what the server says, unless you've started typing.
  useEffect(() => {
    if (!open) return;
    touched.current = false;
    const seed = (status: PersonStatus | null) => {
      const live = status ? liveStatus(status) : null;
      setCurrent(live);
      setEmoji(live?.emoji ?? null);
      setText(live?.text ?? "");
      setClear(live?.until ? "keep" : "never");
      setMode(live?.mode ?? "auto");
    };
    seed(chat?.people[user.id]?.status ?? null);
    setPickerOpen(false);
    let live = true;
    apiGet<MyProfile>("/api/me/profile")
      .then((res) => {
        if (live && !touched.current) seed(res.status);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open]);

  const remember = (status: PersonStatus | null) => {
    const me = chat?.people[user.id];
    if (me) chat?.learn({ people: { [user.id]: { ...me, status } } });
  };

  const save = async () => {
    setSaving(true);
    try {
      const expiresAt = clear === "keep" ? (current?.until ?? null) : clearAt(clear);
      const res = await apiPut<{ status: PersonStatus | null }>("/api/me/status", {
        emoji,
        text: text.trim() || null,
        expiresAt,
        mode,
      });
      remember(res.status);
      toast(res.status ? "Status updated" : "Status cleared", { tone: "success" });
      onOpenChange(false);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t save your status", { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await apiDelete("/api/me/status");
      remember(null);
      toast("Status cleared", { tone: "success" });
      onOpenChange(false);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t clear your status", { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const clearOptions: { value: string; label: string }[] = [
    ...(current?.until
      ? [
          {
            value: "keep",
            label: untilLabel(current.until)?.replace("Clears", "Keep: clears") ?? "Keep",
          },
        ]
      : []),
    ...(Object.keys(STATUS_CLEAR_LABEL) as StatusClear[]).map((v) => ({
      value: v,
      label: STATUS_CLEAR_LABEL[v],
    })),
  ];
  const empty = !emoji && !text.trim() && mode === "auto";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={460}>
        <DialogHeader
          title="Set a status"
          description="Shows beside your name in member lists and on your profile, in every workspace."
        />
        <DialogBody className="flex flex-col gap-4">
          <div className="easel-status-input">
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="easel-status-emoji-btn"
                  aria-label={emoji ? "Change status emoji" : "Pick a status emoji"}
                >
                  {emoji ? (
                    <span key={emoji} className="easel-status-emoji-pop">
                      {emoji}
                    </span>
                  ) : (
                    <SmilePlus size={18} className="text-[var(--text-tertiary)]" />
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-[352px] p-0" align="start">
                <IconPicker
                  allowedTabs={["Emoji"]}
                  onChange={(icon) => {
                    if (icon?.type === "emoji") {
                      setEmoji(icon.emoji);
                      setPickerOpen(false);
                    }
                  }}
                />
              </PopoverContent>
            </Popover>
            <Input
              value={text}
              maxLength={STATUS_TEXT_MAX}
              onChange={(e) => {
                touched.current = true;
                setText(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && !saving) {
                  e.preventDefault();
                  void save();
                }
              }}
              placeholder="What’s happening?"
              aria-label="Status"
              className="h-9 flex-1 shadow-none"
              autoFocus
            />
            {emoji || text ? (
              <button
                type="button"
                className="easel-status-clear"
                aria-label="Clear emoji and text"
                onClick={() => {
                  setEmoji(null);
                  setText("");
                }}
              >
                <X size={14} />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-1.5" aria-label="Suggestions">
            {STATUS_PRESETS.map((p) => (
              <button
                key={p.text}
                type="button"
                className="easel-status-chip"
                onClick={() => {
                  setEmoji(p.emoji);
                  setText(p.text);
                  setClear(p.clear);
                }}
              >
                <span aria-hidden>{p.emoji}</span>
                {p.text}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">Show me as</span>
            <div className="easel-segmented" role="radiogroup" aria-label="Show me as">
              {AVAILABILITIES.map((a) => (
                <button
                  key={a}
                  type="button"
                  role="radio"
                  aria-checked={mode === a}
                  className={cn("easel-segmented-item", mode === a && "is-active")}
                  onClick={() => setMode(a)}
                >
                  <span className={cn("easel-status-swatch", DOT_TONE[a])} aria-hidden />
                  {AVAILABILITY_LABEL[a]}
                </button>
              ))}
            </div>
            <span className="text-[12px] text-[var(--text-tertiary)]">
              {mode === "auto"
                ? "Green while you’re in Easel, grey when you’re not."
                : mode === "busy"
                  ? "A red dot, whether or not you’re here. It doesn’t mute anything."
                  : "An amber dot, whether or not you’re here."}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <label htmlFor="status-clear" className="text-[13px] font-medium">
              Clear after
            </label>
            <Select
              id="status-clear"
              value={clear}
              onValueChange={(v) => setClear(v as ClearChoice)}
              options={clearOptions}
              className="w-[190px]"
            />
          </div>
        </DialogBody>
        <DialogFooter>
          {current ? (
            <Button
              variant="subtle"
              className="mr-auto"
              onClick={() => void remove()}
              disabled={saving}
            >
              Clear status
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={saving}>
            {empty && current ? "Clear status" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
