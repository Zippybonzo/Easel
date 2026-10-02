"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { AtSign, Bookmark, Link2, PanelTop } from "@/ui/icons";
import { TextSelection } from "@tiptap/pm/state";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { canEmbed, embedHeight, internalPageId, linkLabel, providerOf } from "./embed-url";
import { liveView } from "./live-view";

export type PastedUrl = {
  url: string;
  from: number;
  to: number;
  blockId: string;
  left: number;
  top: number;
};

type Choice = "dismiss" | "mention" | "bookmark" | "embed";

function linkRange(editor: any, pasted: PastedUrl): { from: number; to: number } | null {
  const view = liveView(editor);
  if (!view) return null;
  const { doc } = view.state;
  const size = doc.content.size;
  if (pasted.to <= size && doc.textBetween(pasted.from, pasted.to) === pasted.url)
    return { from: pasted.from, to: pasted.to };
  let found: { from: number; to: number } | null = null;
  doc.descendants((node: any, pos: number) => {
    if (found || !node.isText) return !found;
    const index = (node.text as string).indexOf(pasted.url);
    if (index >= 0) found = { from: pos + index, to: pos + index + pasted.url.length };
    return false;
  });
  return found;
}

function removeLink(editor: any, pasted: PastedUrl): boolean {
  const range = linkRange(editor, pasted);
  if (!range) return false;
  editor.transact((tr: any) => tr.delete(range.from, range.to));
  return true;
}

function placeBlock(editor: any, pasted: PastedUrl, block: any) {
  if (!removeLink(editor, pasted)) return;
  const current = editor.getBlock(pasted.blockId);
  if (!current) return;
  const empty = Array.isArray(current.content) && current.content.length === 0;
  if (empty && current.type === "paragraph") editor.replaceBlocks([current.id], [block]);
  else editor.insertBlocks([block], current.id, "after");
}

async function linkTitle(url: string): Promise<string> {
  const timeout = new Promise<string>((resolve) => setTimeout(() => resolve(""), 2500));
  const fetch = apiGet<{ title: string }>(`/api/bookmark?url=${encodeURIComponent(url)}`)
    .then((r) => (r.title && r.title !== url ? r.title : ""))
    .catch(() => "");
  return Promise.race([fetch, timeout]);
}

async function applyChoice(editor: any, pasted: PastedUrl, choice: Choice) {
  if (choice === "dismiss") return;
  if (choice === "bookmark")
    return placeBlock(editor, pasted, { type: "bookmark", props: { url: pasted.url } });
  if (choice === "embed") {
    const provider = providerOf(pasted.url) ?? "";
    return placeBlock(editor, pasted, {
      type: "embed",
      props: { url: pasted.url, provider, height: embedHeight(pasted.url, provider) },
    });
  }
  const pageId = internalPageId(pasted.url, location.origin);
  const label = pageId ? "" : (await linkTitle(pasted.url)) || linkLabel(pasted.url);
  const range = linkRange(editor, pasted);
  if (!range) return;
  editor.transact((tr: any) => {
    tr.delete(range.from, range.to);
    tr.setSelection(TextSelection.create(tr.doc, range.from));
  });
  editor.insertInlineContent([
    {
      type: "mention",
      props: pageId
        ? { kind: "page", id: pageId, label: "", date: "", reminder: "", remindUser: "", url: "" }
        : { kind: "link", id: "", label, date: "", reminder: "", remindUser: "", url: pasted.url },
    },
  ]);
}

export function PasteUrlMenu({
  editor,
  pasted,
  onClose,
}: {
  editor: any;
  pasted: PastedUrl;
  onClose: () => void;
}) {
  const pageId = internalPageId(pasted.url, location.origin);
  const embeddable = !pageId && canEmbed(pasted.url, location.origin);
  const choices: { id: Choice; label: string; icon: React.ReactNode }[] = [
    { id: "mention", label: pageId ? "Mention page" : "Mention", icon: <AtSign size={15} /> },
    { id: "dismiss", label: "URL", icon: <Link2 size={15} /> },
    ...(pageId
      ? []
      : [{ id: "bookmark" as const, label: "Bookmark", icon: <Bookmark size={15} /> }]),
    ...(embeddable ? [{ id: "embed" as const, label: "Embed", icon: <PanelTop size={15} /> }] : []),
  ];
  const [active, setActive] = useState(1);
  const ref = useRef<HTMLDivElement | null>(null);
  const state = useRef({ active, choices });
  state.current = { active, choices };

  const choose = (choice: Choice) => {
    onClose();
    void applyChoice(editor, pasted, choice);
  };
  const chooseRef = useRef(choose);
  chooseRef.current = choose;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { choices: list } = state.current;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setActive((i) => (i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        chooseRef.current(list[state.current.active]!.id);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (!["Shift", "Meta", "Control", "Alt"].includes(e.key)) onClose();
    };
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      className="easel-popper fixed z-50 w-[220px] rounded-[12px] bg-[var(--bg-primary)] p-1 text-[14px]"
      style={{
        left: Math.max(8, Math.min(pasted.left, window.innerWidth - 228)),
        top: Math.min(pasted.top + 6, window.innerHeight - 180),
        boxShadow: "var(--shadow-popover)",
      }}
    >
      <div className="px-2 pb-1 pt-1 text-[11px] font-medium text-[var(--text-tertiary)]">
        Paste as
      </div>
      {choices.map((choice, index) => (
        <button
          key={choice.id}
          type="button"
          role="menuitem"
          onMouseEnter={() => setActive(index)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => choose(choice.id)}
          className={cn(
            "flex h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[var(--text-primary)]",
            index === active && "bg-[var(--bg-hover)]",
          )}
        >
          <span className="flex w-4 justify-center text-[var(--text-secondary)]">
            {choice.icon}
          </span>
          {choice.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
