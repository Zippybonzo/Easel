"use client";

import { alt, isMac, mod, shift } from "@/lib/keyboard";
import { Dialog, DialogBody, DialogContent, DialogHeader } from "@/ui/dialog";

/** Opens the keyboard shortcuts sheet from anywhere (the shell listens). */
export const OPEN_SHORTCUTS_EVENT = "easel:open-shortcuts";
export const openShortcutsHelp = () => window.dispatchEvent(new Event(OPEN_SHORTCUTS_EVENT));

type Row = { label: string; keys: string[][] };

/**
 * Every combination here is handled somewhere in the app; keep it beside them: the shell
 * (`shell.tsx`), quick find (`quick-find.tsx`), the editor (`src/editor/editor.tsx` and
 * BlockNote's own block shortcuts) and toasts (`src/ui/toast.tsx`).
 */
const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "Getting around",
    rows: [
      { label: "Search and jump to a page", keys: [["Mod", "K"]] },
      { label: "Back", keys: [["Mod", "["]] },
      { label: "Forward", keys: [["Mod", "]"]] },
      { label: "New page", keys: [["Mod", "Shift", "N"]] },
      { label: "Show or hide the sidebar", keys: [["Mod", "\\"]] },
      { label: "Settings", keys: [["Mod", ","]] },
      { label: "Switch between light and dark", keys: [["Mod", "Shift", "L"]] },
      { label: "Undo the last action", keys: [["Mod", "Z"]] },
      { label: "Keyboard shortcuts", keys: [["Mod", "/"]] },
    ],
  },
  {
    title: "In search",
    rows: [
      { label: "Next or previous result", keys: [["↓"], ["↑"]] },
      { label: "Step through the results", keys: [["Mod", "K"]] },
      { label: "Open", keys: [["Enter"]] },
      { label: "Open in a new tab", keys: [["Mod", "Enter"]] },
      { label: "Look inside the highlighted page", keys: [["→"]] },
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
      {
        label: "Heading 1, 2, 3",
        keys: [
          ["Mod", "Alt", "1"],
          ["Mod", "Alt", "2"],
          ["Mod", "Alt", "3"],
        ],
      },
      { label: "Bulleted list", keys: [["Mod", "Shift", "8"]] },
      { label: "Numbered list", keys: [["Mod", "Shift", "7"]] },
      { label: "To-do list", keys: [["Mod", "Shift", "9"]] },
      { label: "Indent or outdent", keys: [["Tab"], ["Shift", "Tab"]] },
      { label: "Duplicate the block", keys: [["Mod", "D"]] },
      { label: "Comment", keys: [["Mod", "Shift", "M"]] },
      { label: "Copy a link to the block", keys: [["Alt", "Shift", "L"]] },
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
                {group.rows.map((row) => (
                  <div
                    key={row.label}
                    className="flex min-h-8 items-center justify-between gap-4 border-b border-[var(--border)] py-1 last:border-b-0"
                  >
                    <dt className="min-w-0 text-[14px] [text-wrap:pretty]">{row.label}</dt>
                    <dd className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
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
