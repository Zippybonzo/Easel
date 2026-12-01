"use client";

import { useAi } from "@/ai/context";
import { ApiError, apiPost } from "@/lib/fetcher";
import { AiMark } from "@/ui/ai";
import { Loader2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useRef, useState } from "react";
import type { MailEditorHandle } from "./mail-editor";

const TONES = ["Professional", "Friendly", "Direct", "Confident", "Casual", "Apologetic"];
const LANGUAGES = [
  "English",
  "Spanish",
  "French",
  "German",
  "Portuguese",
  "Italian",
  "Japanese",
  "Chinese",
];

type Run = {
  action: "improve" | "fix" | "shorter" | "longer" | "tone" | "translate" | "custom" | "reply";
  tone?: string;
  language?: string;
  instruction?: string;
};

/**
 * The editor's AI writing tools, in the compose window: on the selection, or the whole email
 * when nothing is selected. ⌘J opens it. "Draft a reply" writes from the conversation (and any
 * notes already in the body). Each change is one step ⌘Z can take back.
 */
export function ComposeAiMenu({
  editorRef,
  replyToMessageId,
  subject,
  className,
}: {
  editorRef: React.MutableRefObject<MailEditorHandle | null>;
  replyToMessageId?: string | null;
  subject: string;
  className: string;
}) {
  const ai = useAi();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState("");
  const host = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "j") return;
      // Only for the compose window the caret is in.
      const win = host.current?.closest("[data-compose-window]");
      if (!win?.contains(document.activeElement)) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!ai.can("writing")) return null;

  const run = async (spec: Run) => {
    setOpen(false);
    const editor = editorRef.current;
    if (!editor || busy) return;
    setBusy(true);
    try {
      const where = await editor.transform(async (markdown) => {
        const res = await apiPost<{ text: string }>("/api/mail/ai/write", {
          ...spec,
          text: markdown,
          replyToMessageId: replyToMessageId ?? null,
          subject: subject || null,
        });
        return res.text;
      });
      if (where)
        toast(
          where === "selection"
            ? "Rewrote the selection. ⌘Z puts it back."
            : "Rewrote the email. ⌘Z puts it back.",
          { duration: 3000 },
        );
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "The AI couldn’t do that just now", {
        tone: "error",
      });
    } finally {
      setBusy(false);
      setAsk("");
    }
  };

  return (
    <Menu open={open} onOpenChange={setOpen}>
      <Tooltip label="AI writing" shortcut="Mod+J" side="top">
        <MenuTrigger asChild>
          <button
            ref={host}
            type="button"
            aria-label="AI writing"
            className={className}
            disabled={busy}
          >
            {busy ? <Loader2 size={16} className="easel-spin" /> : <AiMark size={16} />}
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="start" side="top" className="w-[260px]">
        <form
          className="p-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (ask.trim()) void run({ action: "custom", instruction: ask.trim() });
          }}
        >
          <Input
            autoFocus
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="Ask AI to edit…"
            className="h-8 text-[13px]"
            aria-label="Ask AI to edit"
          />
        </form>
        {replyToMessageId ? (
          <>
            <MenuItem icon={<AiMark size={14} />} onSelect={() => void run({ action: "reply" })}>
              Draft a reply
            </MenuItem>
            <MenuSeparator />
          </>
        ) : null}
        <MenuLabel>Edit the selection, or the whole email</MenuLabel>
        <MenuItem onSelect={() => void run({ action: "improve" })}>Improve writing</MenuItem>
        <MenuItem onSelect={() => void run({ action: "fix" })}>Fix spelling & grammar</MenuItem>
        <MenuItem onSelect={() => void run({ action: "shorter" })}>Make shorter</MenuItem>
        <MenuItem onSelect={() => void run({ action: "longer" })}>Make longer</MenuItem>
        <MenuSub>
          <MenuSubTrigger>Change tone</MenuSubTrigger>
          <MenuSubContent>
            {TONES.map((t) => (
              <MenuItem
                key={t}
                onSelect={() => void run({ action: "tone", tone: t.toLowerCase() })}
              >
                {t}
              </MenuItem>
            ))}
          </MenuSubContent>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger>Translate</MenuSubTrigger>
          <MenuSubContent>
            {LANGUAGES.map((l) => (
              <MenuItem key={l} onSelect={() => void run({ action: "translate", language: l })}>
                {l}
              </MenuItem>
            ))}
          </MenuSubContent>
        </MenuSub>
      </MenuContent>
    </Menu>
  );
}
