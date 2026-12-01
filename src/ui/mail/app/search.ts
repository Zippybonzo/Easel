import type { FilterGroup } from "@/database/types";
import type { MailDatabaseInfo } from "@/lib/mail/types";

/**
 * Mail search as chips: `from:` and `to:` people, `label:`, `has:attachment`, `is:unread` /
 * `is:read` / `is:starred`. Each chip is an ordinary filter condition on the Mail database, so
 * search narrows whatever view is open exactly as a view's own filter would; free text is the
 * database's search.
 */
export type SearchChip =
  | { kind: "from" | "to"; value: string; label: string }
  | { kind: "label"; value: string; label: string; color: string }
  | { kind: "has"; value: "attachment"; label: string }
  | { kind: "is"; value: "unread" | "read" | "starred"; label: string };

export const OPERATORS = ["from:", "to:", "label:", "has:", "is:"] as const;

/** `from:emma` → { op: "from", rest: "emma" }; plain text → null. */
export function operatorOf(text: string): { op: string; rest: string } | null {
  const m = /^(from|to|label|has|is):(.*)$/i.exec(text.trimStart());
  return m ? { op: m[1]!.toLowerCase(), rest: m[2]!.trim() } : null;
}

export const chipKey = (c: SearchChip) => `${c.kind}:${c.value}`;

export function chipText(c: SearchChip): string {
  switch (c.kind) {
    case "from":
      return `From ${c.label}`;
    case "to":
      return `To ${c.label}`;
    case "label":
      return c.label;
    case "has":
      return "Has attachment";
    case "is":
      return c.value === "unread" ? "Unread" : c.value === "read" ? "Read" : "Starred";
  }
}

export function chipConditions(
  chips: SearchChip[],
  info: MailDatabaseInfo,
): FilterGroup["conditions"] {
  const p = info.props;
  return chips.flatMap((c): FilterGroup["conditions"] => {
    switch (c.kind) {
      case "from":
        return [{ property: p.from, operator: "contains", value: c.value }];
      case "to":
        return [{ property: p.to, operator: "contains", value: c.value }];
      case "label":
        return [{ property: p.labels, operator: "contains", value: c.value }];
      case "has":
        return [{ property: p.attachments, operator: "is", value: true }];
      case "is": {
        if (c.value === "starred" && info.states.Starred)
          return [{ property: p.state, operator: "contains", value: info.states.Starred }];
        if (!info.states.Unread) return [];
        return [
          {
            property: p.state,
            operator: c.value === "unread" ? "contains" : "does_not_contain",
            value: info.states.Unread,
          },
        ];
      }
    }
  });
}
