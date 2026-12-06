import { type NotionColor, notionColors } from "@/lib/colors";

export type ColorKind = "text" | "background";
export type ColorChoice = { kind: ColorKind; color: NotionColor };

const KEY = "easel:last-colors";
export const LAST_USED_LIMIT = 3;

export function parseLastUsed(raw: string | null): ColorChoice[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (c): c is ColorChoice =>
          !!c &&
          typeof c === "object" &&
          (c.kind === "text" || c.kind === "background") &&
          notionColors.includes(c.color),
      )
      .slice(0, LAST_USED_LIMIT);
  } catch {
    return [];
  }
}

export function pushLastUsed(list: ColorChoice[], choice: ColorChoice): ColorChoice[] {
  return [choice, ...list.filter((c) => c.kind !== choice.kind || c.color !== choice.color)].slice(
    0,
    LAST_USED_LIMIT,
  );
}

export function readLastUsed(): ColorChoice[] {
  try {
    return parseLastUsed(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

export function rememberColor(choice: ColorChoice) {
  if (choice.color === "default") return;
  try {
    localStorage.setItem(KEY, JSON.stringify(pushLastUsed(readLastUsed(), choice)));
  } catch {}
}
