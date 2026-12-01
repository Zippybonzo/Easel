/** SMTP wire format without I/O: reading replies and preparing DATA. Pure and unit tested. */

export type SmtpReply = { code: number; lines: string[] };

/**
 * Takes one complete reply off the front of `text`: lines `250-…` continue, `250 …` ends it.
 * Returns null until the last line has arrived.
 */
export function takeReply(text: string): { reply: SmtpReply; rest: string } | null {
  const lines: string[] = [];
  let pos = 0;
  for (;;) {
    const end = text.indexOf("\r\n", pos);
    if (end < 0) return null;
    const line = text.slice(pos, end);
    pos = end + 2;
    const m = /^(\d{3})([ -])?(.*)$/.exec(line);
    if (!m) continue;
    lines.push(m[3] ?? "");
    if (m[2] !== "-") return { reply: { code: Number(m[1]), lines }, rest: text.slice(pos) };
  }
}

/** EHLO's lines after the greeting, as capability keywords: STARTTLS, AUTH PLAIN LOGIN, SIZE… */
export function capabilities(reply: SmtpReply): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of reply.lines.slice(1)) {
    const [key, ...rest] = line.trim().split(/\s+/);
    if (key) out.set(key.toUpperCase(), rest.join(" ").toUpperCase());
  }
  return out;
}

/**
 * The message as DATA wants it: CRLF line endings, a dot doubled at the start of any line
 * (RFC 5321 §4.5.2), ending with the lone-dot terminator.
 */
export function dotStuff(message: string): string {
  const normal = message.replace(/\r?\n/g, "\r\n").replace(/\r(?!\n)/g, "\r\n");
  const stuffed = normal.replace(/(^|\r\n)\./g, "$1..");
  return `${stuffed.endsWith("\r\n") ? stuffed : `${stuffed}\r\n`}.\r\n`;
}

/** `AUTH PLAIN` initial response: base64("\0user\0pass"), UTF-8. */
export function authPlain(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`\u0000${username}\u0000${password}`);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export const base64Utf8 = (value: string): string => {
  let bin = "";
  for (const b of new TextEncoder().encode(value)) bin += String.fromCharCode(b);
  return btoa(bin);
};

/** A message without its Bcc header: recipients get the envelope, not the list. */
export function stripBcc(raw: string): string {
  const split = raw.indexOf("\r\n\r\n");
  if (split < 0) return raw;
  const head = raw.slice(0, split).replace(/^Bcc:.*(?:\r\n[ \t].*)*\r\n?/gim, "");
  return `${head.replace(/\r\n$/, "")}${raw.slice(split)}`;
}
