"use client";

import { cn } from "@/lib/cn";
import { Database, Table2, Type } from "@/ui/icons";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type PastedGrid, gridSummary, textBlocksOf } from "./paste-table";
import { turnIntoDatabase } from "./turn-into-database";

export type PastedTable = {
  blockId: string;
  grid: PastedGrid;
  /** A dropped file's name, which names the database. */
  title?: string;
  left: number;
  top: number;
};

type Choice = "database" | "table" | "text";

type ToastFn = Parameters<typeof turnIntoDatabase>[2]["toast"];

/**
 * After a spreadsheet range, CSV or a .csv file lands on an empty page as a table: "Make this a
 * database" is what Enter does (property types are worked out from the values, and the toast
 * that follows has Undo). Escape, or just typing on, keeps the table; "Keep as text" puts the
 * lines back as they were pasted. Like the pasted-link menu, it never takes focus.
 */
export function PasteTableMenu({
  editor,
  pasted,
  pageId,
  toast,
  onClose,
}: {
  editor: any;
  pasted: PastedTable;
  pageId: string | null;
  toast: ToastFn;
  onClose: () => void;
}) {
  const choices: { id: Choice; label: string; icon: React.ReactNode }[] = [
    ...(pageId
      ? [{ id: "database" as const, label: "Make this a database", icon: <Database size={15} /> }]
      : []),
    { id: "table", label: "Keep as table", icon: <Table2 size={15} /> },
    { id: "text", label: "Keep as text", icon: <Type size={15} /> },
  ];
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement | null>(null);
  const [said, setSaid] = useState("");
  const state = useRef({ active, choices });
  state.current = { active, choices };

  const activeLabel = choices[active]?.label;
  const opening = useRef(true);
  useEffect(() => {
    const first = opening.current;
    opening.current = false;
    const timer = setTimeout(
      () =>
        setSaid(
          first
            ? `Pasted a table, ${gridSummary(pasted.grid)}. ${activeLabel}: press Enter, or use the arrow keys to choose another. Escape keeps the table.`
            : (activeLabel ?? ""),
        ),
      first ? 300 : 0,
    );
    return () => clearTimeout(timer);
  }, [activeLabel, pasted.grid]);

  const choose = (choice: Choice) => {
    onClose();
    const block = editor.getBlock(pasted.blockId);
    if (!block) return;
    if (choice === "database")
      void turnIntoDatabase(editor, [block], { pageId, toast, title: pasted.title });
    else if (choice === "text") {
      try {
        editor.replaceBlocks([block.id], textBlocksOf(pasted.grid));
      } catch {}
    }
  };
  const chooseRef = useRef(choose);
  chooseRef.current = choose;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Keys that belong to an IME composition are not for the menu (Enter would pick an option).
      if (e.isComposing || e.keyCode === 229) return;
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
      aria-label="Pasted table"
      className="easel-popper fixed z-50 w-[240px] rounded-[8px] bg-[var(--bg-primary)] p-1 text-[14px]"
      style={{
        left: Math.max(8, Math.min(pasted.left, window.innerWidth - 248)),
        top: Math.max(8, Math.min(pasted.top + 6, window.innerHeight - 160)),
        boxShadow: "var(--shadow-popover)",
      }}
    >
      <div role="status" className="sr-only">
        {said}
      </div>
      <div
        className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]"
        aria-hidden
      >
        {gridSummary(pasted.grid)}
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
            "flex min-h-[28px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[var(--text-primary)]",
            // The highlight lands at once and eases off the row it leaves.
            index === active ? "bg-[var(--bg-hover)]" : "transition-colors",
          )}
        >
          <span className="flex w-4 shrink-0 justify-center text-[var(--text-secondary)]">
            {choice.icon}
          </span>
          <span className="min-w-0 flex-1 truncate">{choice.label}</span>
          {index === 0 && choice.id === "database" ? (
            <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]" aria-hidden>
              ↵
            </span>
          ) : null}
        </button>
      ))}
    </div>,
    document.body,
  );
}
