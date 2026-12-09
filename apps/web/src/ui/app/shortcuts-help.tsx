"use client";

import { useAi } from "@/ai/context";
import { alt, isMac, mod, shift } from "@/lib/keyboard";
import { Dialog, DialogBody, DialogContent, DialogHeader } from "@/ui/dialog";
import { NEW_PAGE_KEYS } from "./new-page-key";

/** Opens the keyboard shortcuts sheet from anywhere (the shell listens). */
export const OPEN_SHORTCUTS_EVENT = "easel:open-shortcuts";
export const openShortcutsHelp = () => window.dispatchEvent(new Event(OPEN_SHORTCUTS_EVENT));

type Row = { label: string; keys: string[][]; ai?: boolean };

/** "Turn into": ⌘⌥ and a digit on a Mac, Ctrl+Shift and a digit elsewhere. */
const turnInto = (...digits: string[]) =>
  digits.map((digit) => (isMac ? ["Mod", "Alt", digit] : ["Ctrl", "Shift", digit]));

/**
 * Every combination here is handled somewhere in the app; keep it beside them: the shell
 * (`shell.tsx`), quick find (`quick-find/index.tsx`), the editor (`src/editor/**`) and toasts
 * (`src/ui/toast.tsx`).
 */
const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "Getting around",
    rows: [
      {
        label: "Search and jump to a page",
        keys: isMac
          ? [
              ["Mod", "K"],
              ["Mod", "P"],
            ]
          : [["Mod", "K"]],
      },
      { label: "Back", keys: [["Mod", "["]] },
      { label: "Forward", keys: [["Mod", "]"]] },
      { label: "New page", keys: [NEW_PAGE_KEYS] },
      { label: "Show or hide the sidebar", keys: [["Mod", "\\"]] },
      { label: "Settings", keys: [["Mod", ","]] },
      { label: "Switch between light and dark", keys: [["Mod", "Shift", "L"]] },
      { label: "Undo the last action", keys: [["Mod", "Z"]] },
      { label: "Keyboard shortcuts", keys: [["Mod", "/"], ["?"]] },
      { label: "Ask Easel Agent", keys: [["Mod", "J"]], ai: true },
    ],
  },
  {
    title: "In search",
    rows: [
      { label: "Next or previous result", keys: [["↓"], ["↑"]] },
      { label: "Press again to move down the list (add Shift to move up)", keys: [["Mod", "K"]] },
      { label: "Open", keys: [["Enter"]] },
      { label: "Open in a new tab", keys: [["Mod", "Enter"]] },
      { label: "Look inside the highlighted page", keys: [["→"]] },
      { label: "Next or previous type", keys: [["Tab"], ["Shift", "Tab"]] },
      { label: "All, pages, rows, databases, bases", keys: [["Alt", "1–5"]] },
      { label: "Go to the filters", keys: [["Alt", "F"]] },
      { label: "Change the sort", keys: [["Alt", "S"]] },
      { label: "Remove the last filter (empty search)", keys: [["Backspace"]] },
      { label: "Filter as you type", keys: [["in:"], ["by:"], ["type:"], ["edited:"], ["is:"]] },
      { label: "Commands", keys: [[">"]] },
      { label: "Close", keys: [["Esc"]] },
    ],
  },
  {
    title: "Writing",
    rows: [
      { label: "Insert a block", keys: [["/"]] },
      { label: "Mention a person, page or date", keys: [["@"]] },
      { label: "Link to a page", keys: [["[["]] },
      { label: "Emoji", keys: [[":"]] },
      {
        label: "Bold, italic, underline",
        keys: [
          ["Mod", "B"],
          ["Mod", "I"],
          ["Mod", "U"],
        ],
      },
      { label: "Indent or outdent", keys: [["Tab"], ["Shift", "Tab"]] },
      { label: "Comment", keys: [["Mod", "Shift", "M"]] },
    ],
  },
  {
    title: "Blocks",
    rows: [
      { label: "Select the current block", keys: [["Esc"]] },
      { label: "Move the selection", keys: [["↑"], ["↓"]] },
      {
        label: "Extend the selection",
        keys: [
          ["Shift", "↑"],
          ["Shift", "↓"],
        ],
      },
      { label: "Edit the selected block", keys: [["Enter"]] },
      { label: "Select every block", keys: [["Mod", "A"]] },
      { label: "Delete the selected blocks", keys: [["Backspace"]] },
      {
        label: "Move blocks up or down",
        keys: [
          ["Mod", "Shift", "↑"],
          ["Mod", "Shift", "↓"],
        ],
      },
      { label: "Duplicate", keys: [["Mod", "D"]] },
      { label: "Block actions", keys: [["Mod", "/"]] },
      { label: "Copy a link to the block", keys: [["Alt", "Shift", "L"]] },
      { label: "Turn into text", keys: turnInto("0") },
      { label: "Turn into heading 1, 2, 3", keys: turnInto("1", "2", "3") },
      { label: "Turn into to-do, bulleted, numbered list", keys: turnInto("4", "5", "6") },
      { label: "Turn into toggle, code, page", keys: turnInto("7", "8", "9") },
    ],
  },
];

const KEY_NAMES: Record<string, () => string> = {
  Mod: mod,
  Shift: shift,
  Alt: alt,
  Enter: () => (isMac ? "↵" : "Enter"),
};

function Combo({ keys }: { keys: string[] }) {
  return (
    <span className="flex items-center gap-0.5">
      {keys.map((key) => (
        <kbd
          key={key}
          className="flex h-[22px] min-w-[22px] items-center justify-center rounded-[4px] bg-[var(--bg-hover)] px-1.5 font-sans text-[12px] text-[var(--text-secondary)]"
        >
          {KEY_NAMES[key]?.() ?? key}
        </kbd>
      ))}
    </span>
  );
}

export function ShortcutsHelp({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const agent = useAi().can("agent");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={560}>
        <DialogHeader title="Keyboard shortcuts" />
        <DialogBody className="flex flex-col gap-5">
          {GROUPS.map((group) => (
            <section key={group.title} aria-label={group.title}>
              <h3 className="mb-1 text-[12px] font-medium text-[var(--text-secondary)]">
                {group.title}
              </h3>
              <dl className="flex flex-col">
                {group.rows
                  .filter((row) => agent || !row.ai)
                  .map((row) => (
                    <div
                      key={row.label}
                      className="flex min-h-8 items-center justify-between gap-4 border-b border-[var(--border)] py-1 last:border-b-0"
                    >
                      <dt className="min-w-0 text-[14px] [text-wrap:pretty]">{row.label}</dt>
                      {/* Combos sit well apart and keys within one close together, so two
                          alternatives ("Ctrl /", "?") aren't read as one long combo. */}
                      <dd className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
                        {row.keys.map((keys) => (
                          <Combo key={keys.join("+")} keys={keys} />
                        ))}
                      </dd>
                    </div>
                  ))}
              </dl>
            </section>
          ))}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
