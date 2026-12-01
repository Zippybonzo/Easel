"use client";

import { Dialog, DialogBody, DialogContent, DialogHeader } from "@/ui/dialog";
import { Kbd } from "./bits";

const GROUPS: { title: string; rows: [string[], string][] }[] = [
  {
    title: "Move around",
    rows: [
      [["G", "I"], "Go to Inbox"],
      [["G", "S"], "Go to Starred"],
      [["G", "D"], "Go to Drafts"],
      [["G", "A"], "Go to All mail"],
      [["↑", "↓"], "Move between emails (in a table)"],
      [["Enter"], "Open an email"],
      [["Esc"], "Close it"],
    ],
  },
  {
    title: "With an email open",
    rows: [
      [["E"], "Archive"],
      [["#"], "Delete"],
      [["S"], "Star"],
      [["⇧", "U"], "Mark unread"],
      [["R"], "Reply"],
      [["A"], "Reply all"],
      [["F"], "Forward"],
    ],
  },
  {
    title: "Write",
    rows: [
      [["C"], "New email"],
      [["⌘", "Enter"], "Send"],
      [["/"], "Blocks and snippets"],
    ],
  },
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent maxWidth={620}>
        <DialogHeader
          title="Keyboard shortcuts"
          description="Mail is quickest without the mouse."
        />
        <DialogBody className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h3 className="mb-2 text-[12px] font-medium text-[var(--text-tertiary)]">
                {g.title}
              </h3>
              <ul className="space-y-1.5">
                {g.rows.map(([keys, label]) => (
                  <li key={label} className="flex items-center justify-between gap-3 text-[14px]">
                    <span>{label}</span>
                    <span className="flex gap-1">
                      {keys.map((k) => (
                        <Kbd key={k}>{k}</Kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
