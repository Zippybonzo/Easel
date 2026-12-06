/**
 * Typed filters for quick find and the search screen: `in:general`, `by:ada`, `type:database`,
 * `edited:week`, `is:favorite`, `sort:edited`, `@ada`. A token that is finished (followed by a
 * space) and names exactly one thing becomes a filter and leaves the text; the token being typed
 * at the end gets suggestions instead. Pure, so it is tested on its own.
 */
import {
  EDITED_LABELS,
  type FilterKey,
  SORT_LABELS,
  type SearchFilters,
  type SearchSort,
  type SearchType,
  TYPE_LABELS,
} from "./search-params";

export type SyntaxPerson = { id: string; name: string; username?: string | null };
export type SyntaxContext = {
  /** The signed-in person, for `by:me`. */
  me: string | null;
  members: readonly SyntaxPerson[];
  teamspaces: readonly { id: string; name: string }[];
  /** The page quick find was opened on, for `in:here`. */
  currentPage: { id: string; title: string } | null;
};

export type OperatorKey =
  | "type"
  | "in"
  | "by"
  | "editor"
  | "edited"
  | "after"
  | "before"
  | "is"
  | "sort";

/** What people type before the colon, and what it means. `@name` is `by:name`. */
const KEYS: Record<string, OperatorKey> = {
  type: "type",
  t: "type",
  in: "in",
  where: "in",
  by: "by",
  author: "by",
  creator: "by",
  editor: "editor",
  "edited-by": "editor",
  editedby: "editor",
  edited: "edited",
  updated: "edited",
  after: "after",
  since: "after",
  before: "before",
  until: "before",
  is: "is",
  sort: "sort",
};

/** The operators, as the help line and the key suggestions show them. */
export const OPERATOR_HELP: { key: string; example: string; description: string }[] = [
  { key: "in:", example: "in:general", description: "A teamspace, private, here or title" },
  { key: "by:", example: "by:me", description: "Created by" },
  { key: "editor:", example: "editor:ada", description: "Last edited by" },
  { key: "type:", example: "type:database", description: "Pages, rows, databases or bases" },
  { key: "edited:", example: "edited:week", description: "Today, week, month, year or a date" },
  { key: "is:", example: "is:favorite", description: "Favourite, shared or private" },
  { key: "sort:", example: "sort:edited", description: "Best, edited or created" },
];

export type SuggestionKind =
  | "type"
  | "teamspace"
  | "private"
  | "page"
  | "title"
  | "person"
  | "date"
  | "favorite"
  | "shared"
  | "sort"
  | "operator";

export type Suggestion = {
  /** Stable for the list: the canonical token, e.g. `in:general`. */
  id: string;
  kind: SuggestionKind;
  /** e.g. "In", "Created by", "Type". */
  group: string;
  label: string;
  /** For people: their id, so the row can show an avatar. */
  personId?: string;
  /** The filter this sets; null for an operator name (it only completes the text). */
  filter: FilterKey | "sort" | null;
  apply: (filters: SearchFilters) => SearchFilters;
  /** For operator-name suggestions: the text that replaces the token, e.g. `in:`. */
  complete?: string;
};

/** Case, accents and separators don't matter: "Product design" = "product-design". */
export const fold = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[\s_\-.]+/g, "");

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const shiftDay = (day: string, by: number): string => {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d! + by));
  return date.toISOString().slice(0, 10);
};

type Token = { start: number; end: number; raw: string; open: boolean };

/** Whitespace-separated tokens; a double-quoted stretch stays in one token. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let start = -1;
  let quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    const end = i === text.length;
    if (!end && ch === '"') quoted = !quoted;
    const space = !end && !quoted && /\s/.test(ch!);
    if (start === -1) {
      if (!end && !space) start = i;
      continue;
    }
    if (space || end) {
      tokens.push({ start, end: i, raw: text.slice(start, i), open: end });
      start = -1;
    }
  }
  return tokens;
}

/** A token's operator and value, if it is one: `in:"Product design"` → in, Product design. */
export function readOperator(raw: string): { key: OperatorKey; value: string } | null {
  if (raw.startsWith("@")) return { key: "by", value: unquote(raw.slice(1)) };
  const colon = raw.indexOf(":");
  if (colon <= 0) return null;
  const key = KEYS[raw.slice(0, colon).toLowerCase()];
  if (!key) return null;
  return { key, value: unquote(raw.slice(colon + 1)) };
}

const unquote = (value: string) => value.replace(/^"/, "").replace(/"$/, "");

const TYPE_WORDS: Record<string, Exclude<SearchType, "">> = {
  page: "page",
  pages: "page",
  doc: "page",
  docs: "page",
  document: "page",
  documents: "page",
  row: "row",
  rows: "row",
  entry: "row",
  entries: "row",
  item: "row",
  items: "row",
  record: "row",
  records: "row",
  database: "database",
  databases: "database",
  db: "database",
  dbs: "database",
  table: "database",
  tables: "database",
  base: "base",
  bases: "base",
};

const EDITED_WORDS: Record<string, "today" | "week" | "month" | "year"> = {
  today: "today",
  day: "today",
  "1d": "today",
  week: "week",
  w: "week",
  "7d": "week",
  month: "month",
  m: "month",
  "30d": "month",
  year: "year",
  y: "year",
  "365d": "year",
};

const SORT_WORDS: Record<string, SearchSort> = {
  best: "relevance",
  bestmatch: "relevance",
  relevance: "relevance",
  match: "relevance",
  edited: "edited",
  lastedited: "edited",
  recent: "edited",
  updated: "edited",
  created: "created",
  new: "created",
  newest: "created",
};

const IS_WORDS: Record<string, "favorites" | "shared" | "private"> = {
  favorite: "favorites",
  favorites: "favorites",
  favourite: "favorites",
  favourites: "favorites",
  fav: "favorites",
  favs: "favorites",
  starred: "favorites",
  shared: "shared",
  sharedwithme: "shared",
  private: "private",
};

const where =
  (
    patch: Partial<Pick<SearchFilters, "teamspaceId" | "private" | "within">>,
  ): ((f: SearchFilters) => SearchFilters) =>
  (f) => ({
    ...f,
    teamspaceId: "",
    private: false,
    within: "",
    ...patch,
  });

const personSuggestion = (
  key: "by" | "editor",
  person: SyntaxPerson,
  me: string | null,
): Suggestion => {
  const field = key === "by" ? "createdBy" : "editedBy";
  const isMe = person.id === me;
  return {
    id: `${key}:${isMe ? "me" : (person.username ?? person.name)}`,
    kind: "person",
    group: key === "by" ? "Created by" : "Last edited by",
    label: isMe ? `Me (${person.name})` : person.name,
    personId: person.id,
    filter: field,
    apply: (f) => ({ ...f, [field]: person.id }),
  };
};

/** Every value an operator can take, best first; the caller narrows them by what was typed. */
function candidates(key: OperatorKey, ctx: SyntaxContext): { words: string[]; s: Suggestion }[] {
  switch (key) {
    case "type":
      return (Object.keys(TYPE_LABELS) as Exclude<SearchType, "">[]).map((type) => ({
        words: Object.entries(TYPE_WORDS)
          .filter(([, t]) => t === type)
          .map(([w]) => w),
        s: {
          id: `type:${type}`,
          kind: "type",
          group: "Type",
          label: TYPE_LABELS[type],
          filter: "type",
          apply: (f) => ({ ...f, type }),
        },
      }));
    case "in": {
      const out: { words: string[]; s: Suggestion }[] = [];
      if (ctx.currentPage)
        out.push({
          words: ["here", "this", "thispage", "page", fold(ctx.currentPage.title)],
          s: {
            id: "in:here",
            kind: "page",
            group: "In",
            label: `Inside ${ctx.currentPage.title || "Untitled"}`,
            filter: "where",
            apply: where({ within: ctx.currentPage.id }),
          },
        });
      out.push({
        words: ["private", "mine"],
        s: {
          id: "in:private",
          kind: "private",
          group: "In",
          label: "Private",
          filter: "where",
          apply: where({ private: true }),
        },
      });
      for (const t of ctx.teamspaces)
        out.push({
          words: [fold(t.name)],
          s: {
            id: `in:${t.name.includes(" ") ? `"${t.name}"` : t.name}`,
            kind: "teamspace",
            group: "In",
            label: t.name,
            filter: "where",
            apply: where({ teamspaceId: t.id }),
          },
        });
      out.push({
        words: ["title", "titles"],
        s: {
          id: "in:title",
          kind: "title",
          group: "Search in",
          label: "Titles only",
          filter: "titleOnly",
          apply: (f) => ({ ...f, titleOnly: true }),
        },
      });
      return out;
    }
    case "by":
    case "editor": {
      const me = ctx.members.find((m) => m.id === ctx.me);
      const people = me ? [me, ...ctx.members.filter((m) => m.id !== ctx.me)] : [...ctx.members];
      return people.map((person) => ({
        words: [
          ...(person.id === ctx.me ? ["me", "myself"] : []),
          fold(person.name),
          ...person.name.split(/\s+/).map(fold),
          ...(person.username ? [fold(person.username)] : []),
        ],
        s: personSuggestion(key, person, ctx.me),
      }));
    }
    case "edited":
      return (["today", "week", "month", "year"] as const).map((edited) => ({
        words: Object.entries(EDITED_WORDS)
          .filter(([, e]) => e === edited)
          .map(([w]) => w),
        s: {
          id: `edited:${edited}`,
          kind: "date",
          group: "Edited",
          label: EDITED_LABELS[edited],
          filter: "edited",
          apply: (f) => ({ ...f, edited, from: "", to: "" }),
        },
      }));
    case "is":
      return [
        {
          words: ["favorite", "favourite", "favorites", "favourites", "fav", "starred"],
          s: {
            id: "is:favorite",
            kind: "favorite",
            group: "Is",
            label: "Favourites",
            filter: "favorites",
            apply: (f) => ({ ...f, favorites: true }),
          },
        },
        {
          words: ["shared", "sharedwithme"],
          s: {
            id: "is:shared",
            kind: "shared",
            group: "Is",
            label: "Shared with me",
            filter: "shared",
            apply: (f) => ({ ...f, shared: true }),
          },
        },
        {
          words: ["private"],
          s: {
            id: "is:private",
            kind: "private",
            group: "Is",
            label: "Private",
            filter: "where",
            apply: where({ private: true }),
          },
        },
      ];
    case "sort":
      return (["relevance", "edited", "created"] as const).map((sort) => ({
        words: Object.entries(SORT_WORDS)
          .filter(([, s]) => s === sort)
          .map(([w]) => w),
        s: {
          id: `sort:${sort === "relevance" ? "best" : sort}`,
          kind: "sort",
          group: "Sort",
          label: SORT_LABELS[sort],
          filter: "sort",
          apply: (f) => ({ ...f, sort }),
        },
      }));
    case "after":
    case "before":
      return [];
  }
}

/** A date operator's value as a filter: `edited:2026-10-01`, `edited:2026-10-01..2026-10-31`. */
function dateSuggestion(key: OperatorKey, value: string): Suggestion | null {
  let from = "";
  let to = "";
  if (key === "edited") {
    const [a = "", b] = value.split("..");
    if (b === undefined) {
      if (!DATE.test(a)) return null;
      from = a;
    } else {
      if ((a && !DATE.test(a)) || (b && !DATE.test(b)) || (!a && !b)) return null;
      from = a;
      to = b;
    }
  } else if (key === "after" && DATE.test(value)) from = value;
  else if (key === "before" && DATE.test(value)) to = shiftDay(value, -1);
  else return null;
  const label = from && to ? `${from} – ${to}` : from ? `Since ${from}` : `Until ${to}`;
  return {
    id: `edited:${from}${to || from ? ".." : ""}${to}`,
    kind: "date",
    group: "Edited",
    label,
    filter: "edited",
    apply: (f) => ({
      ...f,
      edited: "custom",
      // after: and before: each set one end and keep the other.
      from: key === "before" ? (f.edited === "custom" ? f.from : "") : from,
      to: key === "after" ? (f.edited === "custom" ? f.to : "") : to,
    }),
  };
}

/** Values for an operator that start with (or contain) what was typed, best first. */
export function suggestValues(
  key: OperatorKey,
  value: string,
  ctx: SyntaxContext,
  limit = 8,
): Suggestion[] {
  const date = dateSuggestion(key, value);
  if (date) return [date];
  const typed = fold(value);
  const list = candidates(key, ctx);
  if (!typed) return list.slice(0, limit).map((c) => c.s);
  const exact: Suggestion[] = [];
  const prefix: Suggestion[] = [];
  const inside: Suggestion[] = [];
  for (const c of list) {
    if (c.words.some((w) => w === typed)) exact.push(c.s);
    else if (c.words.some((w) => w.startsWith(typed))) prefix.push(c.s);
    else if (typed.length > 1 && c.words.some((w) => w.includes(typed))) inside.push(c.s);
  }
  return [...exact, ...prefix, ...inside].slice(0, limit);
}

/** The one thing a finished token names: an exact word, or the only one it starts. */
export function resolveOperator(
  key: OperatorKey,
  value: string,
  ctx: SyntaxContext,
): Suggestion | null {
  const date = dateSuggestion(key, value);
  if (date) return date;
  const typed = fold(value);
  if (!typed) return null;
  const list = candidates(key, ctx);
  const exact = list.filter((c) => c.words.includes(typed));
  if (exact.length === 1) return exact[0]!.s;
  if (exact.length > 1) return null;
  const prefix = list.filter((c) => c.words.some((w) => w.startsWith(typed)));
  return prefix.length === 1 ? prefix[0]!.s : null;
}

/** Operator names that start what is being typed (`ty` → `type:`), for a word with no colon. */
export function suggestKeys(word: string): Suggestion[] {
  const typed = word.toLowerCase();
  if (typed.length < 2 || typed.includes(":")) return [];
  return OPERATOR_HELP.filter((op) => op.key.startsWith(typed) && op.key !== `${typed}:`).map(
    (op) => ({
      id: op.key,
      kind: "operator" as const,
      group: "Filters",
      label: op.key,
      filter: null,
      apply: (f: SearchFilters) => f,
      complete: op.key,
    }),
  );
}

export type ParsedInput = {
  /** The words left to search for, finished operators taken out. */
  text: string;
  filters: SearchFilters;
  /** The filters set from tokens, in the order they were typed. */
  applied: (FilterKey | "sort")[];
};

/**
 * Turns every finished operator token that names exactly one thing into a filter and takes it
 * out of the text. The token being typed (no space after it yet) stays, as does any token that
 * names nothing or several things, so nothing typed is silently lost.
 */
export function applyOperators(
  input: string,
  filters: SearchFilters,
  ctx: SyntaxContext,
): ParsedInput {
  if (input.startsWith(">")) return { text: input, filters, applied: [] };
  let next = filters;
  const applied: (FilterKey | "sort")[] = [];
  const keep: string[] = [];
  let changed = false;
  for (const token of tokenize(input)) {
    const op = token.open ? null : readOperator(token.raw);
    const resolved = op ? resolveOperator(op.key, op.value, ctx) : null;
    if (resolved) {
      next = resolved.apply(next);
      if (resolved.filter) applied.push(resolved.filter);
      changed = true;
    } else keep.push(token.raw);
  }
  if (!changed) return { text: input, filters, applied };
  const trailing = /\s$/.test(input) && keep.length ? " " : "";
  return { text: keep.join(" ") + trailing, filters: next, applied };
}

/** The operator being typed at the end of the input, if any, and where it starts. */
export function openOperator(
  input: string,
): { key: OperatorKey; value: string; start: number } | null {
  if (input.startsWith(">")) return null;
  const last = tokenize(input).at(-1);
  if (!last?.open) return null;
  const op = readOperator(last.raw);
  return op ? { ...op, start: last.start } : null;
}

/** The last word being typed when it isn't an operator yet (`ty` before `type:`). */
export function openWord(input: string): { word: string; start: number } | null {
  if (input.startsWith(">")) return null;
  const last = tokenize(input).at(-1);
  if (!last?.open || readOperator(last.raw)) return null;
  return { word: last.raw, start: last.start };
}

/** Commands mode: the input starts with `>`; returns what follows it. */
export const commandQuery = (input: string): string | null =>
  input.startsWith(">") ? input.slice(1).trim() : null;

/** A short label for a set filter, as its chip shows it. */
export function filterLabel(
  filters: SearchFilters,
  key: FilterKey,
  names: {
    teamspace: (id: string) => string | undefined;
    person: (id: string) => string | undefined;
    page: (id: string) => string | undefined;
    me: string | null;
  },
): string {
  const person = (id: string) => (id === names.me ? "me" : (names.person(id) ?? "someone"));
  switch (key) {
    case "type":
      return filters.type ? TYPE_LABELS[filters.type] : "";
    case "where":
      return filters.teamspaceId
        ? (names.teamspace(filters.teamspaceId) ?? "Teamspace")
        : filters.private
          ? "Private"
          : filters.within
            ? `Inside ${names.page(filters.within) || "page"}`
            : "";
    case "createdBy":
      return `Created by ${person(filters.createdBy)}`;
    case "editedBy":
      return `Edited by ${person(filters.editedBy)}`;
    case "edited":
      if (filters.edited === "custom")
        return filters.from && filters.to
          ? `Edited ${filters.from} – ${filters.to}`
          : filters.from
            ? `Edited since ${filters.from}`
            : `Edited until ${filters.to}`;
      return filters.edited ? `Edited: ${EDITED_LABELS[filters.edited]}` : "";
    case "titleOnly":
      return "Titles only";
    case "favorites":
      return "Favourites";
    case "shared":
      return "Shared with me";
  }
}
