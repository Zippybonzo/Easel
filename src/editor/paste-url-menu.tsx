"use client";

import { viewLinkFromUrl } from "@/database/view-tabs";
import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { AtSign, Bookmark, Database, Link2, PanelTop } from "@/ui/icons";
import { TextSelection } from "@tiptap/pm/state";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEaselEditorContext } from "./blocks/editor-context";
import { createLinkedView } from "./blocks/linked-view";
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

type Choice = "dismiss" | "mention" | "bookmark" | "embed" | "linked";

type LinkedTarget = { databaseId: string; viewId: string | null; title: string };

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

async function placeLinkedView(
  editor: any,
  pasted: PastedUrl,
  target: LinkedTarget,
  pageId: string | null,
) {
  const blockId = crypto.randomUUID();
  const props = await createLinkedView({
    blockId,
    pageId,
    databaseId: target.databaseId,
    title: target.title,
    fromViewId: target.viewId,
  });
  placeBlock(editor, pasted, { id: blockId, type: "linkedDatabase", props });
}

async function applyChoice(
  editor: any,
  pasted: PastedUrl,
  choice: Choice,
  linked?: { target: LinkedTarget; pageId: string | null },
) {
  if (choice === "dismiss") return;
  if (choice === "linked" && linked) {
    try {
      return await placeLinkedView(editor, pasted, linked.target, linked.pageId);
    } catch {
      choice = "mention";
    }
  }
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
  const { pageId: hostPageId } = useEaselEditorContext();
  const [target, setTarget] = useState<LinkedTarget | null>(null);

  useEffect(() => {
    const link = pageId ? viewLinkFromUrl(pasted.url, location.origin) : null;
    if (!link || link.databaseId === hostPageId) return;
    let live = true;
    apiGet<{ title: string; views: { id: string }[] }>(`/api/databases/${link.databaseId}`)
      .then((db) => {
        if (!live) return;
        const viewId =
          link.viewId && db.views.some((v) => v.id === link.viewId) ? link.viewId : null;
        setTarget({ databaseId: link.databaseId, viewId, title: db.title });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pageId, pasted.url, hostPageId]);

  const choices: { id: Choice; label: string; icon: React.ReactNode }[] = [
    {
      id: "mention",
      label: pageId ? (target ? "Mention database" : "Mention page") : "Mention",
      icon: <AtSign size={15} />,
    },
    { id: "dismiss", label: "URL", icon: <Link2 size={15} /> },
    ...(target
      ? [{ id: "linked" as const, label: "Create linked view", icon: <Database size={15} /> }]
      : []),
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
    void applyChoice(editor, pasted, choice, target ? { target, pageId: hostPageId } : undefined);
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
      aria-label="Paste as"
      className="easel-popper fixed z-50 w-[220px] rounded-[12px] bg-[var(--bg-primary)] p-1 text-[14px]"
      style={{
        left: Math.max(8, Math.min(pasted.left, window.innerWidth - 228)),
        top: Math.min(pasted.top + 6, window.innerHeight - 180),
        boxShadow: "var(--shadow-popover)",
      }}
    >
      <div
        className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-tertiary)]"
        aria-hidden
      >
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
            "flex min-h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[var(--text-primary)]",
            index === active && "bg-[var(--bg-hover)]",
          )}
        >
          <span className="flex w-4 shrink-0 justify-center text-[var(--text-secondary)]">
            {choice.icon}
          </span>
          <span className="min-w-0 flex-1 truncate">{choice.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
