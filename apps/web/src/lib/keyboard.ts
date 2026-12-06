export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const mod = () => (isMac ? "⌘" : "Ctrl");
export const alt = () => (isMac ? "⌥" : "Alt");
export const shift = () => (isMac ? "⇧" : "Shift");

export function matches(e: KeyboardEvent, combo: string): boolean {
  const parts = combo
    .toLowerCase()
    .split("+")
    .map((p) => p.trim());
  const key = parts[parts.length - 1]!;
  const wantMod = parts.includes("mod");
  const wantShift = parts.includes("shift");
  const wantAlt = parts.includes("alt");
  const modDown = isMac ? e.metaKey : e.ctrlKey;
  if (wantMod !== modDown) return false;
  if (wantShift !== e.shiftKey) return false;
  if (wantAlt !== e.altKey) return false;
  return e.key.toLowerCase() === key;
}

export function formatCombo(combo: string): string {
  return combo
    .split("+")
    .map((p) => {
      const k = p.trim().toLowerCase();
      if (k === "mod") return mod();
      if (k === "shift") return shift();
      if (k === "alt") return alt();
      if (k === "enter") return "↵";
      if (k === "escape") return "Esc";
      return k.length === 1 ? k.toUpperCase() : k[0]!.toUpperCase() + k.slice(1);
    })
    .join(isMac ? "" : "+");
}
