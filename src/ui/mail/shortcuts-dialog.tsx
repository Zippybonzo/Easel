"use client";

import { Dialog, DialogBody, DialogContent, DialogHeader } from "@/ui/dialog";
import { Kbd } from "./bits";

const GROUPS: { title: string; rows: [string[], string][] }[] = [
  {
    title: "Move around",
    rows: [
      [["J"], "Next conversation"],
      [["K"], "Previous conversation"],
      [["Enter"], "Open conversation"],
      [["U"], "Back to the list"],
      [["G", "I"], "Go to Inbox"],
      [["G", "S"], "Go to Starred"],
      [["G", "T"], "Go to Sent"],
      [["G", "D"], "Go to Drafts"],
      [["/"], "Search"],
    ],
  },
  {
    title: "Act",
    rows: [
      [["E"], "Archive"],
      [["#"], "Move to trash"],
      [["S"], "Star"],
      [["⇧", "U"], "Mark unread"],
      [["L"], "Label"],
      [["X"], "Select"],
      [["⇧", "I"], "Mark read"],
    ],
  },
  {
    title: "Write",
    rows: [
      [["C"], "Compose"],
      [["R"], "Reply"],
      [["A"], "Reply all"],
      [["F"], "Forward"],
      [["⌘", "Enter"], "Send"],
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
