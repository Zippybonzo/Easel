import type { ReactNode } from "react";

type Common = { icon?: ReactNode; disabled?: boolean };

export type MenuEntry =
  | ({
      type: "item";
      label: ReactNode;
      shortcut?: string;
      danger?: boolean;
      onSelect: () => void;
    } & Common)
  | ({
      type: "check";
      label: ReactNode;
      shortcut?: string;
      checked: boolean;
      onChange: (checked: boolean) => void;
    } & Common)
  | {
      type: "radios";
      value: string;
      onChange: (value: string) => void;
      options: { value: string; label: ReactNode; icon?: ReactNode; disabled?: boolean }[];
    }
  | ({ type: "sub"; label: ReactNode; entries: MenuInput[] } & Common)
  | { type: "label"; label: ReactNode }
  | { type: "separator" }
  | { type: "custom"; node: ReactNode };

/** Menus are written with `cond && entry`, so falsy values are allowed and dropped. */
export type MenuInput = MenuEntry | false | null | undefined;

const separator = (entry: MenuEntry) => entry.type === "separator";

const actionable = (entry: MenuEntry) => entry.type !== "separator" && entry.type !== "label";

/**
 * Drops conditional holes, empty submenus and headings with nothing under them,
 * and collapses separators so a menu never starts or ends with one or shows two
 * in a row, whichever groups happen to be hidden for this viewer.
 */
export function tidyEntries(input: readonly MenuInput[]): MenuEntry[] {
  const entries: MenuEntry[] = [];
  for (const raw of input) {
    if (!raw) continue;
    if (raw.type === "sub") {
      const inner = tidyEntries(raw.entries);
      if (!inner.some(actionable)) continue;
      entries.push({ ...raw, entries: inner });
    } else if (raw.type === "radios" && !raw.options.length) continue;
    else entries.push(raw);
  }

  const kept: MenuEntry[] = [];
  entries.forEach((entry, i) => {
    if (entry.type === "label") {
      const next = entries[i + 1];
      if (!next || separator(next) || next.type === "label") return;
    }
    const previous = kept[kept.length - 1];
    if (separator(entry) && (!previous || separator(previous))) return;
    kept.push(entry);
  });
  while (kept.length && separator(kept[kept.length - 1]!)) kept.pop();
  return kept;
}
