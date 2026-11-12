"use client";

import { formatCombo, isMac } from "@/lib/keyboard";
import { Dialog, DialogBody, DialogContent, DialogHeader } from "@/ui/dialog";

type Shortcut = { keys: string[]; label: string };

/** What the grid answers to. Kept beside the grid's own key handling in `grid/grid.tsx`. */
const GROUPS: { title: string; items: Shortcut[] }[] = [
  {
    title: "Move around",
    items: [
      { keys: ["↑", "↓", "←", "→"], label: "Move between cells" },
      { keys: ["Tab"], label: "Next cell" },
      { keys: ["Shift+Tab"], label: "Previous cell" },
      { keys: ["Mod+↑", "Mod+↓"], label: "First or last record" },
      { keys: ["Home", "End"], label: "First or last field" },
      { keys: ["Page Up", "Page Down"], label: "Up or down a screen" },
      { keys: ["Mod+F"], label: "Search this view" },
    ],
  },
  {
    title: "Select",
    items: [
      { keys: ["Shift+↑", "Shift+↓", "Shift+←", "Shift+→"], label: "Extend the selected cells" },
      {
        keys: ["Shift+Click"],
        label: "Select a range of cells, or a whole column from its header",
      },
      { keys: ["Mod+A"], label: "Select every record in the view" },
      { keys: ["Escape"], label: "Clear the selection" },
    ],
  },
  {
    title: "Edit",
    items: [
      { keys: ["Enter"], label: "Edit the cell" },
      { keys: ["Space"], label: "Expand the record, or tick a checkbox" },
      { keys: ["Shift+Enter"], label: "Expand the record" },
      { keys: ["Backspace"], label: "Clear the selected cells" },
      { keys: ["Mod+C"], label: "Copy the selected cells" },
      { keys: ["Mod+V"], label: "Paste, adding records when the paste runs past the end" },
      { keys: ["Mod+D"], label: "Fill down from the top selected cell" },
      { keys: ["Mod+Z"], label: "Undo" },
      { keys: ["Mod+Shift+Z"], label: "Redo" },
    ],
  },
];

/** Modifiers read as this platform writes them; key names are shown as written above. */
const show = (combo: string) =>
  combo
    .split("+")
    .map((part) => (["Mod", "Shift", "Enter", "Escape"].includes(part) ? formatCombo(part) : part))
    .join(isMac ? " " : "+");

export function ShortcutsDialog({
  open,
  onOpenChange,
}: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={520}>
        <DialogHeader title="Keyboard shortcuts" description="For the grid view of a table." />
        <DialogBody className="flex flex-col gap-5">
          {GROUPS.map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h3 className="mb-1 text-[12px] font-medium text-[var(--text-tertiary)]">
                {g.title}
              </h3>
              <dl className="flex flex-col">
                {g.items.map((s) => (
                  <div
                    key={s.label}
                    className="flex min-h-8 items-center justify-between gap-4 border-b border-[var(--border)] py-1 last:border-b-0"
                  >
                    <dt className="min-w-0 text-[14px] [text-wrap:pretty]">{s.label}</dt>
                    <dd className="flex shrink-0 flex-wrap justify-end gap-1">
                      {s.keys.map((k) => (
                        <kbd
                          key={k}
                          className="flex h-[22px] min-w-[22px] items-center justify-center rounded-[4px] bg-[var(--bg-hover)] px-1.5 font-sans text-[12px] text-[var(--text-secondary)]"
                        >
                          {show(k)}
                        </kbd>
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
