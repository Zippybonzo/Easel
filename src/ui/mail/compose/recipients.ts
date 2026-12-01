import type { Recipient } from "@/lib/mail/types";

const ADDRESS = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\.]{2,}$/;

export const isValidAddress = (address: string): boolean =>
  address.length <= 254 && ADDRESS.test(address.trim());

/**
 * Whatever was typed or pasted into a recipient field: "ada@x.test", "Ada <ada@x.test>",
 * "ada@x.test, bob@x.test; cy@x.test", a column copied from a sheet. Entries that are not an
 * address are kept (the chip shows red) so nothing typed is silently lost.
 */
export function parseRecipients(input: string): Recipient[] {
  // Split on commas, semicolons and newlines that are not inside "quotes" or <brackets>.
  const segments: string[] = [];
  let current = "";
  let quoted = false;
  let angle = false;
  for (const ch of input) {
    if (ch === '"' && !angle) quoted = !quoted;
    else if (ch === "<" && !quoted) angle = true;
    else if (ch === ">" && !quoted) angle = false;
    if (!quoted && !angle && (ch === "," || ch === ";" || ch === "\n")) {
      segments.push(current);
      current = "";
    } else current += ch;
  }
  segments.push(current);

  const out: Recipient[] = [];
  for (const segment of segments) {
    const text = segment.trim();
    if (!text) continue;
    const named = /^(.*?)\s*<([^<>\s]+)>\s*$/.exec(text);
    if (named) {
      const name = named[1]!
        .trim()
        .replace(/^"(.*)"$/, "$1")
        .trim();
      out.push({ address: named[2]!.trim(), name: name || null });
      continue;
    }
    // Spaces between bare addresses ("a@x.test b@x.test") also separate them.
    for (const part of text.split(/\s+/)) {
      const address = part.replace(/^[<(]+|[>)]+$/g, "");
      if (address) out.push({ address, name: null });
    }
  }
  return out;
}

export function mergeRecipients(list: Recipient[], added: Recipient[]): Recipient[] {
  const seen = new Set(list.map((r) => r.address.toLowerCase()));
  const next = [...list];
  for (const r of added) {
    const key = r.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(r);
  }
  return next;
}

export const recipientLabel = (r: Recipient): string => r.name?.trim() || r.address;
