/**
 * IMAP4rev1 wire format, without any I/O: framing responses out of a byte stream (literals
 * included), tokenising them, and reading the responses Mail uses (SELECT data, SEARCH, LIST,
 * FETCH, COPYUID). Pure, so it is unit tested; ./client.ts does the socket side.
 */

export type ImapValue = string | Uint8Array | null | ImapValue[];

/** One response as it came off the wire: text pieces with literal bytes in between. */
export type RawResponse = { parts: (string | Uint8Array)[] };

const CR = 13;
const LF = 10;
const utf8 = new TextDecoder("utf-8");

/** Looks for the end of a line (CRLF) from `from`; -1 if not there yet. */
function lineEnd(buf: Uint8Array, from: number): number {
  for (let i = from; i < buf.length - 1; i++) if (buf[i] === CR && buf[i + 1] === LF) return i;
  return -1;
}

/**
 * Takes one complete response off the front of `buf`. A line ending in `{n}` (or `{n+}`) is
 * followed by n bytes of literal and then the rest of the response. Returns null until the
 * whole response has arrived.
 */
export function takeResponse(buf: Uint8Array): { response: RawResponse; rest: Uint8Array } | null {
  const parts: (string | Uint8Array)[] = [];
  let pos = 0;
  for (;;) {
    const end = lineEnd(buf, pos);
    if (end < 0) return null;
    const line = utf8.decode(buf.subarray(pos, end));
    const literal = /\{(\d+)\+?\}$/.exec(line);
    if (!literal) {
      parts.push(line);
      return { response: { parts }, rest: buf.subarray(end + 2) };
    }
    const size = Number(literal[1]);
    const start = end + 2;
    if (buf.length < start + size) return null;
    parts.push(line.slice(0, literal.index));
    parts.push(buf.slice(start, start + size));
    pos = start + size;
  }
}

/** The text of a response with literals shown as `{n}` (for logs and response codes). */
export const responseText = (r: RawResponse): string =>
  r.parts.map((p) => (typeof p === "string" ? p : `{${p.length}}`)).join("");

/**
 * Tokenises a response into atoms, quoted strings, literals (bytes), NIL (null) and
 * parenthesised lists. Square brackets stay inside the atom they belong to, so `BODY[]`,
 * `BODY[HEADER.FIELDS (DATE)]` and `[UIDVALIDITY 3]` are single tokens.
 */
export function tokenize(r: RawResponse): ImapValue[] {
  const root: ImapValue[] = [];
  const stack: ImapValue[][] = [root];
  const top = () => stack[stack.length - 1]!;
  for (const part of r.parts) {
    if (typeof part !== "string") {
      top().push(part);
      continue;
    }
    let i = 0;
    while (i < part.length) {
      const ch = part[i]!;
      if (ch === " ") {
        i++;
      } else if (ch === "(") {
        const list: ImapValue[] = [];
        top().push(list);
        stack.push(list);
        i++;
      } else if (ch === ")") {
        if (stack.length > 1) stack.pop();
        i++;
      } else if (ch === '"') {
        let out = "";
        i++;
        while (i < part.length && part[i] !== '"') {
          if (part[i] === "\\" && i + 1 < part.length) i++;
          out += part[i];
          i++;
        }
        i++;
        top().push(out);
      } else {
        let out = "";
        let depth = 0;
        while (i < part.length) {
          const c = part[i]!;
          if (c === "[") depth++;
          else if (c === "]") depth = Math.max(0, depth - 1);
          else if (depth === 0 && (c === " " || c === "(" || c === ")")) break;
          out += c;
          i++;
        }
        top().push(out.toUpperCase() === "NIL" ? null : out);
      }
    }
  }
  return root;
}

export type Tagged = { tag: string; status: "OK" | "NO" | "BAD"; text: string };

/** `A12 OK [COPYUID …] done` → the tag, status and the rest. Null for untagged and `+`. */
export function parseTagged(r: RawResponse): Tagged | null {
  const m = /^([A-Za-z0-9]+) (OK|NO|BAD)\b ?(.*)$/i.exec(responseText(r));
  if (!m || m[1] === "*" || m[1] === "+") return null;
  return { tag: m[1]!, status: m[2]!.toUpperCase() as Tagged["status"], text: m[3] ?? "" };
}

export const isUntagged = (r: RawResponse) =>
  typeof r.parts[0] === "string" && r.parts[0].startsWith("* ");
export const isContinuation = (r: RawResponse) =>
  typeof r.parts[0] === "string" && r.parts[0].startsWith("+");

/** `[UIDVALIDITY 3857529045]` and friends, from any response text. */
export function responseCode(text: string, code: string): string | null {
  const m = new RegExp(`\\[${code}(?: ([^\\]]*))?\\]`, "i").exec(text);
  return m ? (m[1] ?? "") : null;
}

export type SelectInfo = { exists: number; uidValidity: number | null; uidNext: number | null };

/** What SELECT tells us, from its untagged responses. */
export function parseSelect(untagged: RawResponse[]): SelectInfo {
  const info: SelectInfo = { exists: 0, uidValidity: null, uidNext: null };
  for (const r of untagged) {
    const text = responseText(r);
    const exists = /^\* (\d+) EXISTS/i.exec(text);
    if (exists) info.exists = Number(exists[1]);
    const validity = responseCode(text, "UIDVALIDITY");
    if (validity) info.uidValidity = Number(validity);
    const next = responseCode(text, "UIDNEXT");
    if (next) info.uidNext = Number(next);
  }
  return info;
}

/** `* SEARCH 4 9 12` (possibly several lines) → [4, 9, 12]. */
export function parseSearch(untagged: RawResponse[]): number[] {
  const out: number[] = [];
  for (const r of untagged) {
    const m = /^\* SEARCH ?(.*)$/i.exec(responseText(r));
    if (!m) continue;
    for (const n of m[1]!.trim().split(/\s+/)) if (/^\d+$/.test(n)) out.push(Number(n));
  }
  return out;
}

export type ListEntry = { flags: string[]; delimiter: string | null; name: string };

/** `* LIST (\HasNoChildren \Sent) "/" "Sent Items"` → the mailbox and its attributes. */
export function parseList(untagged: RawResponse[]): ListEntry[] {
  const out: ListEntry[] = [];
  for (const r of untagged) {
    const tokens = tokenize(r);
    if (tokens[0] !== "*" || String(tokens[1]).toUpperCase() !== "LIST") continue;
    const flags = Array.isArray(tokens[2]) ? tokens[2].map((f) => String(f)) : [];
    const delimiter = typeof tokens[3] === "string" ? tokens[3] : null;
    const raw = tokens[4];
    const name = raw instanceof Uint8Array ? utf8.decode(raw) : String(raw ?? "");
    if (name) out.push({ flags, delimiter, name });
  }
  return out;
}

export type SpecialFolders = {
  inbox: string;
  sent?: string;
  archive?: string;
  trash?: string;
  junk?: string;
};

const FALLBACK_NAMES: Record<Exclude<keyof SpecialFolders, "inbox">, RegExp> = {
  sent: /^(\[gmail\][/.])?(sent|sent items|sent messages|sent mail)$/i,
  archive: /^(\[gmail\][/.])?(archive|archives|all mail)$/i,
  trash: /^(\[gmail\][/.])?(trash|deleted items|deleted messages|bin)$/i,
  junk: /^(\[gmail\][/.])?(junk|spam|junk e-mail|junk email|bulk mail)$/i,
};

/** Special-use folders (RFC 6154) by attribute, else by the names servers commonly use. */
export function specialFolders(list: ListEntry[]): SpecialFolders {
  const out: SpecialFolders = { inbox: "INBOX" };
  const byFlag = (flag: string) =>
    list.find((e) => e.flags.some((f) => f.toLowerCase() === flag.toLowerCase()))?.name;
  out.sent = byFlag("\\Sent");
  out.archive = byFlag("\\Archive") ?? byFlag("\\All");
  out.trash = byFlag("\\Trash");
  out.junk = byFlag("\\Junk");
  for (const key of Object.keys(FALLBACK_NAMES) as (keyof typeof FALLBACK_NAMES)[]) {
    if (out[key]) continue;
    const hit = list.find(
      (e) => !e.flags.some((f) => /\\noselect/i.test(f)) && FALLBACK_NAMES[key].test(e.name),
    );
    if (hit) out[key] = hit.name;
  }
  return out;
}

export type FetchedMessage = {
  seq: number;
  uid: number | null;
  flags: string[] | null;
  internalDate: string | null;
  body: Uint8Array | null;
};

/** `* 5 FETCH (UID 12 FLAGS (\Seen) INTERNALDATE "…" BODY[] {n}…)` → its fields. */
export function parseFetch(untagged: RawResponse[]): FetchedMessage[] {
  const out: FetchedMessage[] = [];
  for (const r of untagged) {
    const tokens = tokenize(r);
    if (tokens[0] !== "*" || String(tokens[2]).toUpperCase() !== "FETCH") continue;
    const data = tokens[3];
    if (!Array.isArray(data)) continue;
    const msg: FetchedMessage = {
      seq: Number(tokens[1]),
      uid: null,
      flags: null,
      internalDate: null,
      body: null,
    };
    for (let i = 0; i + 1 < data.length; i += 2) {
      const key = String(data[i]).toUpperCase();
      const value = data[i + 1] ?? null;
      if (key === "UID") msg.uid = Number(value);
      else if (key === "FLAGS") msg.flags = Array.isArray(value) ? value.map((f) => String(f)) : [];
      else if (key === "INTERNALDATE") msg.internalDate = typeof value === "string" ? value : null;
      else if (key.startsWith("BODY[") || key === "RFC822")
        msg.body =
          value instanceof Uint8Array
            ? value
            : typeof value === "string"
              ? new TextEncoder().encode(value)
              : null;
    }
    out.push(msg);
  }
  return out;
}

/** `[COPYUID 38505 304,319:320 3956:3958]` → pairs of source uid → destination uid. */
export function parseCopyUid(
  text: string,
): { uidValidity: number; map: Map<number, number> } | null {
  const code = responseCode(text, "COPYUID");
  if (!code) return null;
  const [validity, from, to] = code.trim().split(/\s+/);
  if (!validity || !from || !to) return null;
  const src = expandSet(from);
  const dst = expandSet(to);
  if (src.length !== dst.length) return null;
  return { uidValidity: Number(validity), map: new Map(src.map((s, i) => [s, dst[i]!])) };
}

/** "1,3:5" → [1, 3, 4, 5]. Capped, since a server could send "1:4294967295". */
export function expandSet(set: string, cap = 10_000): number[] {
  const out: number[] = [];
  for (const piece of set.split(",")) {
    const [a, b] = piece.split(":").map(Number);
    if (!Number.isFinite(a)) continue;
    const lo = Math.min(a!, b ?? a!);
    const hi = Math.max(a!, b ?? a!);
    for (let n = lo; n <= hi && out.length < cap; n++) out.push(n);
  }
  return out;
}

/** [1, 2, 3, 7, 9, 10] → "1:3,7,9:10". */
export function compressSet(uids: number[]): string {
  const sorted = [...new Set(uids)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    out.push(i === j ? `${sorted[i]}` : `${sorted[i]}:${sorted[j]}`);
    i = j + 1;
  }
  return out.join(",");
}

/**
 * An argument for a command: a quoted string when it is safe as one, else a literal (bytes
 * sent after the server's go-ahead). Quoted strings can't carry CR, LF or NUL.
 */
export type ImapArg = string | { literal: Uint8Array };

export function astring(value: string): ImapArg {
  if (/^[\x20-\x7e]*$/.test(value)) return `"${value.replace(/[\\"]/g, "\\$&")}"`;
  return { literal: new TextEncoder().encode(value) };
}

/** IMAP's dates for SEARCH SINCE: `1-Feb-2026`. */
export function imapDate(d: Date): string {
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${d.getUTCDate()}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

/** `"17-Jul-1996 02:44:25 -0700"` → ISO. Null when it can't be read. */
export function parseInternalDate(value: string | null): string | null {
  if (!value) return null;
  const m = /^\s*(\d{1,2})-(\w{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(
    value,
  );
  if (!m) return null;
  const months = "JanFebMarAprMayJunJulAugSepOctNovDec";
  const month = months.indexOf(m[2]!.slice(0, 1).toUpperCase() + m[2]!.slice(1).toLowerCase()) / 3;
  if (month < 0 || !Number.isInteger(month)) return null;
  const utc = Date.UTC(+m[3]!, month, +m[1]!, +m[4]!, +m[5]!, +m[6]!);
  const offset = (m[7] === "-" ? -1 : 1) * (+m[8]! * 60 + +m[9]!) * 60_000;
  return new Date(utc - offset).toISOString();
}

export const hasFlag = (flags: string[] | null | undefined, flag: string) =>
  !!flags?.some((f) => f.toLowerCase() === flag.toLowerCase());

/** Where a message lives: `INBOX:3857529045:12` (folder may contain colons; uid is last). */
export function encodeImapRef(folder: string, uidValidity: number, uid: number): string {
  return `${folder}:${uidValidity}:${uid}`;
}

export function decodeImapRef(ref: string | null | undefined) {
  if (!ref) return null;
  const m = /^(.*):(\d+):(\d+)$/.exec(ref);
  return m ? { folder: m[1]!, uidValidity: Number(m[2]), uid: Number(m[3]) } : null;
}
