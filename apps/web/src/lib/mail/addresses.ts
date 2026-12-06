import type { Recipient } from "./types";

/** Pure helpers for addresses and subjects. Used by the server and the compose UI alike. */

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

export const isEmail = (value: string): boolean => value.length <= 254 && EMAIL.test(value.trim());

export const normaliseAddress = (value: string): string => value.trim().toLowerCase();

/** RFC 2047 encoded words ("=?UTF-8?B?…?=") as they appear in raw headers. */
export function decodeMimeWords(value: string): string {
  return value
    .replace(/(\?=)\s+(=\?)/g, "$1$2")
    .replace(
      /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g,
      (whole, charset: string, enc: string, body: string) => {
        try {
          let bytes: Uint8Array;
          if (enc.toLowerCase() === "b") {
            const bin = atob(body);
            bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
          } else {
            const text = body.replace(/_/g, " ");
            const out: number[] = [];
            for (let i = 0; i < text.length; i++) {
              if (text[i] === "=" && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 1, i + 3))) {
                out.push(Number.parseInt(text.slice(i + 1, i + 3), 16));
                i += 2;
              } else out.push(text.charCodeAt(i));
            }
            bytes = Uint8Array.from(out);
          }
          return new TextDecoder(charset).decode(bytes);
        } catch {
          return whole;
        }
      },
    );
}

/** "Ada <ada@x.com>, bob@y.com" → recipients. Handles quoted names and commas inside them. */
export function parseAddressList(header: string | null | undefined): Recipient[] {
  if (!header) return [];
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = "";
  for (const ch of header) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === "<") depth++;
    if (!quoted && ch === ">") depth = Math.max(0, depth - 1);
    if (ch === "," && !quoted && depth === 0) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  const out: Recipient[] = [];
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    const angle = part.match(/^(.*?)<([^<>]+)>\s*$/);
    const address = normaliseAddress(angle ? angle[2]! : part);
    if (!isEmail(address)) continue;
    const name = angle
      ? decodeMimeWords(
          angle[1]!
            .trim()
            .replace(/^"(.*)"$/, "$1")
            .replace(/\\"/g, '"'),
        ).trim()
      : "";
    out.push({ address, name: name && name.toLowerCase() !== address ? name : null });
  }
  return out;
}

/** `Ada Lovelace <ada@x.com>`, quoting the name when it needs it. */
export function formatRecipient(r: Recipient): string {
  const name = r.name?.trim();
  if (!name) return r.address;
  return /^[\w .'-]+$/.test(name)
    ? `${name} <${r.address}>`
    : `"${name.replace(/["\\]/g, "\\$&")}" <${r.address}>`;
}

/** What a thread is called regardless of "Re:", "Fwd:" and case, to join replies to their thread. */
export function subjectKey(subject: string): string {
  let s = subject.trim();
  for (;;) {
    const next = s.replace(/^\s*((re|fwd?|aw|sv|vs|antw)\s*(\[\d+\])?\s*:\s*)+/i, "");
    if (next === s) break;
    s = next;
  }
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/** "Re: x" without stacking: "Re: Re: x" never happens. */
export const withPrefix = (prefix: "Re" | "Fwd", subject: string): string => {
  const bare = subject.replace(/^\s*((re|fwd?)\s*:\s*)+/i, "").trim();
  return `${prefix}: ${bare}`;
};

export function snippetOf(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Text of an HTML body, enough for a snippet and for search. Not for rendering. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Mail domains Easel receives for, from the MAIL_DOMAINS setting ("zippee.me, example.org"). */
export const parseMailDomains = (setting: string | undefined | null): string[] =>
  Array.from(
    new Set(
      (setting ?? "")
        .split(/[\s,]+/)
        .map((d) => d.trim().toLowerCase())
        .filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)),
    ),
  );

/** The part before the @ of a claimable address: conservative, so it works everywhere. */
export const isValidLocalPart = (local: string): boolean =>
  /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/.test(local) && !local.includes("..");

/** Names the AI and the list show: the person's name, else the local part. */
export const displayName = (r: { name?: string | null; address: string }): string =>
  r.name?.trim() || r.address.split("@")[0]!;
