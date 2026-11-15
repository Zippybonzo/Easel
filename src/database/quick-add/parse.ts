import { parseNaturalDate } from "@/editor/natural-date";
import { type DateOrder, isoFrom, parseTimeInput } from "@/ui/date-picker";
import { propertyType } from "../properties/registry";
import type { PropertyDTO, SelectOptionDTO } from "../types";
import { rankPeople } from "../ui/suggest";

/**
 * Quick add: a new row's title typed as a sentence ("Review contract fri 3pm @ada !high")
 * fills the row's values as well. Everything here is a deterministic reading of the text,
 * and deliberately timid: a phrase is only taken when it is at the end of the title or
 * clearly marked (`@`, `!`, `#`), only into a property that already exists, and only as an
 * option that already exists. A missed phrase costs nothing (it stays in the title); a wrong
 * one would quietly eat part of someone's title, so when in doubt, nothing is recognised.
 *
 * What is recognised (see `tests/unit/quick-add.test.ts` for the table):
 * - `@name` anywhere: a workspace member by full name, first name or (2+ letters) the start
 *   of their name, best-ranked first; `@me` is you. Goes to the first person property.
 * - `!option` anywhere: an option of a select or status property (priority-like names
 *   first), by exact name. `#option` anywhere: a multi-select option first, then a select
 *   or status one, by exact name. Never a new option.
 * - `Property option` or `Property: option` at the end, both names exact ("priority high").
 * - A date at the end, with an optional time and an optional lead-in word (due, by, on, at,
 *   for, from): "tomorrow", "fri 3pm", "next tuesday", "in 2 weeks", "dec 3", "3/12/2026",
 *   "at 9", "3pm". Goes to the view's date property, else the first date property.
 * - Never: bare names ("Call Mark"), bare option words ("Mark as done"), a date that is not
 *   at the end ("Friday report"), a lone month ("May budget review", "Budget review may"),
 *   words that are only dates by abbreviation ("now", "sun", "sat", "wed" alone), vague
 *   periods ("next month", "next year") without "due" or "by", and anything that would leave
 *   the title empty.
 */

export type QuickAddKind = "date" | "person" | "option";

export type QuickAddPiece = {
  /** Stable for the same words, so a dismissed piece stays dismissed while typing goes on. */
  key: string;
  kind: QuickAddKind;
  /** Where the words are in the typed text, end exclusive. */
  start: number;
  end: number;
  /** The words as typed. */
  source: string;
  propertyId: string;
  propertyName: string;
  /** The value as a cell edit stores it. */
  value: unknown;
  /** The value in a few words, for its chip: "Fri 3 PM", "Ada", "High". */
  label: string;
  /** An option's colour, for its chip. */
  color?: string | null;
};

export type QuickAddResult = { title: string; pieces: QuickAddPiece[] };

export type QuickAddProperty = Pick<PropertyDTO, "id" | "name" | "type" | "config"> & {
  sortIndex?: number;
  options?: Pick<SelectOptionDTO, "id" | "name" | "color">[];
};

export type QuickAddMember = { id: string; name: string };

export type QuickAddContext = {
  properties: readonly QuickAddProperty[];
  members: readonly QuickAddMember[];
  meId?: string | null;
  /** The date property the view lays rows out by (calendar, timeline), when it has one. */
  dateProperty?: string | null;
  /** Values of the person property in loaded rows, so the people picked most come first. */
  personValues?: unknown[];
  now?: Date;
  order?: DateOrder;
  twelveHour?: boolean;
};

export type QuickAddOptions = {
  /** Keys of pieces the person turned back into text. */
  ignored?: ReadonlySet<string> | readonly string[];
};

const MARKER = /^[@!#]/;
/** Words that may lead into a date at the end and go with it: "due fri", "by tomorrow". */
const LEAD_INS = new Set(["due", "by", "on", "at", "for", "from", "before", "until"]);
/** Firm lead-ins: what follows is a deadline, even a vague one ("by next month"). */
const FIRM = new Set(["due", "by", "before", "until"]);
/** Words that are dates only by abbreviation, and ordinary words otherwise. */
const AMBIGUOUS = new Set(["sun", "sat", "wed", "mar", "may", "jun", "jan"]);
/** Shorthands parseNaturalDate knows that are far likelier to be words or names here. */
const NEVER = new Set(["now", "tod", "tom"]);
const WEEKDAY_FORMS = new Set(
  "sunday sun monday mon tuesday tue tues wednesday wed weds thursday thu thur thurs friday fri saturday sat".split(
    " ",
  ),
);
const WEEKDAY_NAMES = "sunday monday tuesday wednesday thursday friday saturday".split(" ");
const halfWeekday = (w: string) =>
  w.length >= 3 && !WEEKDAY_FORMS.has(w) && WEEKDAY_NAMES.some((day) => day.startsWith(w));
/** Periods rather than days: taken only after a firm lead-in. */
const VAGUE = new Set(["next month", "next year"]);
const MAX_DATE_WORDS = 5;
const TRAILING_PUNCTUATION = /[.,!?;]+$/;
const SEPARATORS = /^[\s,;:–—-]+|[\s,;:–—-]+$/g;

type Word = { text: string; start: number; end: number };

const wordsOf = (text: string, to = text.length): Word[] => {
  const out: Word[] = [];
  for (const match of text.slice(0, to).matchAll(/\S+/g))
    out.push({ text: match[0], start: match.index!, end: match.index! + match[0].length });
  return out;
};

const lower = (s: string) => s.trim().toLowerCase();
const byOrder = <P extends QuickAddProperty>(list: P[]) =>
  [...list].sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0));

const pad = (n: number) => String(n).padStart(2, "0");
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type When = { y: number; m: number; d: number; time: { hh: number; mm: number } | null };

/** "3pm", "15:30", "9:15am", and after "at" a bare hour read as a working day's ("at 3" is 3 PM). */
function readTime(token: string, afterAt: boolean): { hh: number; mm: number } | null {
  const t = token.replace(/\./g, "").toLowerCase();
  if (t === "noon") return { hh: 12, mm: 0 };
  if (t === "midnight") return { hh: 0, mm: 0 };
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(t);
  if (!match) return null;
  if (match[3] || match[2]) return parseTimeInput(t);
  if (!afterAt) return null;
  const hour = Number(match[1]);
  if (hour > 23) return null;
  if (hour >= 1 && hour <= 6) return { hh: hour + 12, mm: 0 };
  return { hh: hour, mm: 0 };
}

/**
 * The day (and time) a phrase names, or null. `anchored` is true when a lead-in word comes
 * before it, which lets the abbreviations and vague periods count.
 */
export function readWhen(
  phrase: string,
  {
    now,
    order,
    anchored,
    firm,
  }: { now: Date; order?: DateOrder; anchored: boolean; firm: boolean },
): When | null {
  let text = phrase.toLowerCase().replace(TRAILING_PUNCTUATION, "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  let time: { hh: number; mm: number } | null = null;
  const timed =
    /^(.*?)(?:^|\s)(at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?|noon|midnight)$/.exec(
      text,
    );
  if (timed) {
    const parsed = readTime(timed[3]!, !!timed[2] || anchored);
    if (parsed) {
      time = parsed;
      text = timed[1]!.trim();
    }
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!text) {
    // A time alone needs to say it is one: "3pm", "noon", "at 10:30" (not "at 3", "10:30").
    const token = timed?.[3] ?? "";
    const plain = /^\d{1,2}(?::\d{2})?$/.test(token);
    if (!time || (plain && !(token.includes(":") && (timed?.[2] || anchored)))) return null;
    return { y: today.getFullYear(), m: today.getMonth() + 1, d: today.getDate(), time };
  }
  if (NEVER.has(text)) return null;
  if (!anchored && !time && AMBIGUOUS.has(text)) return null;
  // "frida", "monda", "satur" are names or half-typed words, not days.
  if (text.split(" ").some(halfWeekday)) return null;
  if (!firm && VAGUE.has(text)) return null;
  // Only words a date is made of: no stray title words read as part of it.
  if (!/[a-z]/.test(text) && !/[/.-]/.test(text)) return null;
  const date = parseNaturalDate(text, now, order);
  if (!date) return null;
  return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate(), time };
}

export function whenLabel(when: When, now: Date, twelveHour = true): string {
  const day = new Date(when.y, when.m - 1, when.d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  let base: string;
  if (diff === 0) base = "Today";
  else if (diff === 1) base = "Tomorrow";
  else if (diff === -1) base = "Yesterday";
  else if (diff > 1 && diff < 7) base = WEEKDAYS[day.getDay()]!;
  else
    base = `${MONTHS[day.getMonth()]} ${day.getDate()}${day.getFullYear() === now.getFullYear() ? "" : `, ${day.getFullYear()}`}`;
  if (!when.time) return base;
  const { hh, mm } = when.time;
  const clock = twelveHour
    ? `${((hh + 11) % 12) + 1}${mm ? `:${pad(mm)}` : ""} ${hh < 12 ? "AM" : "PM"}`
    : `${pad(hh)}:${pad(mm)}`;
  return `${base} ${clock}`;
}

/** The date property quick add fills: the view's own, else the first date property. */
export function quickAddDateProperty(ctx: QuickAddContext): QuickAddProperty | undefined {
  const dates = byOrder(ctx.properties.filter((p) => p.type === "date"));
  return dates.find((p) => p.id === ctx.dateProperty) ?? dates[0];
}

export function quickAddPersonProperty(ctx: QuickAddContext): QuickAddProperty | undefined {
  return byOrder(ctx.properties.filter((p) => p.type === "person"))[0];
}

/** Whether anything in this database could be recognised at all. */
export function quickAddSupported(ctx: QuickAddContext): boolean {
  return ctx.properties.some(
    (p) =>
      p.type === "date" ||
      (p.type === "person" && ctx.members.length > 0) ||
      (["select", "status", "multi_select"].includes(p.type) && (p.options?.length ?? 0) > 0),
  );
}

type Found = Omit<QuickAddPiece, "key" | "source"> & { start: number; end: number };

function matchPerson(
  phrase: string[],
  ctx: QuickAddContext,
): { member: QuickAddMember; words: number } | null {
  const ranked = rankPeople([...ctx.members], ctx.meId, ctx.personValues ?? []);
  for (let n = Math.min(3, phrase.length); n >= 1; n--) {
    const wanted = lower(phrase.slice(0, n).join(" ")).replace(TRAILING_PUNCTUATION, "");
    if (!wanted) continue;
    if (n === 1 && wanted === "me" && ctx.meId) {
      const me = ctx.members.find((m) => m.id === ctx.meId);
      if (me) return { member: me, words: 1 };
    }
    const full = ranked.find((m) => lower(m.name) === wanted);
    if (full) return { member: full, words: n };
    if (n > 1) continue;
    const first = ranked.find(
      (m) =>
        lower(m.name).split(/\s+/)[0] === wanted || lower(m.name).replace(/\s+/g, "") === wanted,
    );
    if (first) return { member: first, words: 1 };
    if (wanted.length >= 2) {
      const prefix = ranked.find((m) =>
        lower(m.name)
          .split(/\s+/)
          .some((part) => part.startsWith(wanted)),
      );
      if (prefix) return { member: prefix, words: 1 };
    }
  }
  return null;
}

const OPTION_TYPES = {
  "!": ["select", "status", "multi_select"],
  "#": ["multi_select", "select", "status"],
} as const;

function matchOption(
  marker: "!" | "#",
  phrase: string[],
  ctx: QuickAddContext,
): {
  property: QuickAddProperty;
  option: NonNullable<QuickAddProperty["options"]>[number];
  words: number;
} | null {
  const ordered = byOrder(ctx.properties.filter((p) => p.options?.length));
  const rank = (p: QuickAddProperty) => {
    const typeRank = (OPTION_TYPES[marker] as readonly string[]).indexOf(p.type);
    if (typeRank < 0) return -1;
    // `!high` most often means a priority.
    return marker === "!" && /priorit|urgen|severity|importance/i.test(p.name) ? -0.5 : typeRank;
  };
  const candidates = ordered.filter((p) => rank(p) >= -0.5).sort((a, b) => rank(a) - rank(b));
  for (let n = Math.min(3, phrase.length); n >= 1; n--) {
    const wanted = lower(phrase.slice(0, n).join(" ")).replace(TRAILING_PUNCTUATION, "");
    if (!wanted) continue;
    for (const property of candidates) {
      const option = property.options!.find((o) => lower(o.name) === wanted);
      if (option) return { property, option, words: n };
    }
  }
  return null;
}

const isIgnored = (ignored: ReadonlySet<string>, key: string) => ignored.has(key);
const keyOf = (kind: QuickAddKind, source: string) =>
  `${kind}:${source.toLowerCase().replace(/\s+/g, " ").trim()}`;

/** Reads the title someone typed for a new row. Pure; `now` defaults to the current time. */
export function parseQuickAdd(
  text: string,
  ctx: QuickAddContext,
  options: QuickAddOptions = {},
): QuickAddResult {
  const literal: QuickAddResult = { title: text.replace(/\s+/g, " ").trim(), pieces: [] };
  if (!text.trim() || /[\r\n]/.test(text.trim())) return literal;
  const ignored = new Set(options.ignored ?? []);
  const now = ctx.now ?? new Date();
  const found: Found[] = [];
  const taken = new Set<string>();
  const singleValued = (p: QuickAddProperty) =>
    p.type === "select" ||
    p.type === "status" ||
    p.type === "date" ||
    (p.type === "person" && p.config?.limit === "single");
  const canTake = (p: QuickAddProperty) => !(singleValued(p) && taken.has(p.id));

  const all = wordsOf(text);
  const person = quickAddPersonProperty(ctx);

  // 1. Marked words, anywhere: @person, !option, #option.
  const marked: { start: number; end: number }[] = [];
  for (let i = 0; i < all.length; i++) {
    const word = all[i]!;
    if (!MARKER.test(word.text) || word.text.length < 2) continue;
    const marker = word.text[0] as "@" | "!" | "#";
    const rest = [word.text.slice(1)];
    for (let j = i + 1; j < Math.min(all.length, i + 3); j++) {
      if (MARKER.test(all[j]!.text)) break;
      rest.push(all[j]!.text);
    }
    marked.push({ start: word.start, end: word.end });
    if (marker === "@") {
      if (!person || !canTake(person)) continue;
      const hit = matchPerson(rest, ctx);
      if (!hit) continue;
      const end = all[i + hit.words - 1]!.end;
      const source = text.slice(word.start, end);
      if (isIgnored(ignored, keyOf("person", source))) continue;
      const already = found.find((f) => f.kind === "person" && f.value === hit.member.id);
      if (already) continue;
      found.push({
        kind: "person",
        start: word.start,
        end,
        propertyId: person.id,
        propertyName: person.name,
        value: hit.member.id,
        label: hit.member.name,
      });
      taken.add(person.id);
      marked[marked.length - 1]!.end = end;
      i += hit.words - 1;
    } else {
      const hit = matchOption(marker, rest, ctx);
      if (!hit || !canTake(hit.property)) continue;
      const end = all[i + hit.words - 1]!.end;
      const source = text.slice(word.start, end);
      if (isIgnored(ignored, keyOf("option", source))) continue;
      if (found.some((f) => f.propertyId === hit.property.id && f.value === hit.option.id))
        continue;
      found.push({
        kind: "option",
        start: word.start,
        end,
        propertyId: hit.property.id,
        propertyName: hit.property.name,
        value: hit.option.id,
        label: hit.option.name,
        color: hit.option.color,
      });
      taken.add(hit.property.id);
      marked[marked.length - 1]!.end = end;
      i += hit.words - 1;
    }
  }

  // 2. From the end backwards: "Property option", then a date, stepping over marked words.
  const dateProperty = quickAddDateProperty(ctx);
  const choiceProps = byOrder(
    ctx.properties.filter(
      (p) => ["select", "status", "multi_select"].includes(p.type) && p.options?.length,
    ),
  );
  let end = text.trimEnd().length;
  let dated = false;
  for (let guard = 0; guard < 12; guard++) {
    const words = wordsOf(text, end);
    const last = words[words.length - 1];
    if (!last) break;
    const mark = marked.find((m) => m.start <= last.start && m.end >= last.end);
    if (mark) {
      end = text.slice(0, mark.start).trimEnd().length;
      continue;
    }

    // "priority high", "status: in progress"
    const tail = text.slice(0, end).toLowerCase().replace(TRAILING_PUNCTUATION, "");
    let named: Found | null = null;
    for (const property of choiceProps) {
      const name = lower(property.name);
      for (const option of property.options!) {
        const optionName = lower(option.name);
        for (const glue of [": ", ":", " "]) {
          const phrase = `${name}${glue}${optionName}`;
          if (!tail.endsWith(phrase)) continue;
          const start = tail.length - phrase.length;
          if (start > 0 && !/\s/.test(tail[start - 1]!)) continue;
          if (start === 0) continue;
          if (!named || start < named.start)
            named = {
              kind: "option",
              start,
              end,
              propertyId: property.id,
              propertyName: property.name,
              value: option.id,
              label: option.name,
              color: option.color,
            };
        }
      }
    }
    if (named) {
      const property = choiceProps.find((p) => p.id === named.propertyId)!;
      const source = text.slice(named.start, named.end);
      if (isIgnored(ignored, keyOf("option", source)) || !canTake(property)) break;
      found.push(named);
      taken.add(property.id);
      end = text.slice(0, named.start).trimEnd().length;
      continue;
    }

    if (dated || !dateProperty) break;
    let date: Found | null = null;
    let blocked = false;
    for (let n = Math.min(MAX_DATE_WORDS, words.length); n >= 1 && !date; n--) {
      const window = words.slice(words.length - n);
      if (window.some((w) => MARKER.test(w.text))) continue;
      if (LEAD_INS.has(window[0]!.text.toLowerCase())) continue;
      // Lead-in words just before the phrase belong to it ("due by friday").
      let from = words.length - n;
      const leads: string[] = [];
      while (from > 0 && leads.length < 2 && LEAD_INS.has(words[from - 1]!.text.toLowerCase())) {
        from--;
        leads.unshift(words[from]!.text.toLowerCase());
      }
      const phrase = text.slice(window[0]!.start, end);
      const when = readWhen(phrase, {
        now,
        order: ctx.order,
        anchored: leads.length > 0,
        firm: leads.some((w) => FIRM.has(w)),
      });
      if (!when) continue;
      const start = words[from]!.start;
      const source = text.slice(start, end);
      // A date someone turned back into text stays text, as do longer phrases around it.
      const here = keyOf("date", source).slice(5);
      const core = keyOf("date", phrase).slice(5);
      const dismissed = [...ignored]
        .filter((key) => key.startsWith("date:"))
        .some((key) => here.includes(key.slice(5)) || key.slice(5).includes(core));
      if (dismissed) {
        blocked = true;
        break;
      }
      const day = isoFrom({
        y: when.y,
        m: when.m,
        d: when.d,
        hh: when.time?.hh ?? 0,
        mm: when.time?.mm ?? 0,
      });
      date = {
        kind: "date",
        start,
        end,
        propertyId: dateProperty.id,
        propertyName: dateProperty.name,
        value: when.time ? { start: day, hasTime: true } : { start: day },
        label: whenLabel(when, now, ctx.twelveHour ?? true),
      };
    }
    if (!date || blocked) break;
    found.push(date);
    dated = true;
    end = text.slice(0, date.start).trimEnd().length;
  }

  // Values exactly as a cell edit stores them, checked by the property's own type.
  const byId = new Map(ctx.properties.map((p) => [p.id, p]));
  const pieces: QuickAddPiece[] = [];
  for (const f of found) {
    const property = byId.get(f.propertyId);
    if (!property) continue;
    const core = propertyType(property.type);
    const raw =
      property.type === "person" || property.type === "multi_select" ? [f.value] : f.value;
    const checked = core.validate(raw, property.config ?? core.defaultConfig());
    if (!checked.ok) continue;
    const source = text.slice(f.start, f.end);
    pieces.push({ ...f, value: checked.value, source, key: keyOf(f.kind, source) });
  }
  pieces.sort((a, b) => a.start - b.start);

  let title = "";
  let at = 0;
  for (const piece of pieces) {
    title += `${text.slice(at, piece.start)} `;
    at = piece.end;
  }
  title += text.slice(at);
  title = title
    .replace(/\s+/g, " ")
    .replace(SEPARATORS, "")
    .replace(/\s+([,;:])/g, "$1")
    .trim();
  // A title is never eaten whole: "Tomorrow" or "@ada" alone is a title.
  if (!title || !/[\p{L}\p{N}]/u.test(title)) return literal;
  return { title, pieces };
}

/**
 * The values a row gets from its pieces, laid over `base` (the filter's and group's
 * defaults, or the row as it is): a single value replaces, people and tags are added.
 */
export function quickAddValues(
  pieces: readonly QuickAddPiece[],
  base: Record<string, unknown> = {},
  properties: readonly QuickAddProperty[] = [],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const byId = new Map(properties.map((p) => [p.id, p]));
  for (const piece of pieces) {
    const property = byId.get(piece.propertyId);
    if (Array.isArray(piece.value)) {
      const single = property?.type === "person" && property.config?.limit === "single";
      const before = (out[piece.propertyId] ??
        (single
          ? []
          : Array.isArray(base[piece.propertyId])
            ? base[piece.propertyId]
            : [])) as string[];
      const merged = [...new Set([...before, ...(piece.value as string[])])];
      out[piece.propertyId] = single ? merged.slice(-1) : merged;
    } else out[piece.propertyId] = piece.value;
  }
  return out;
}
