import { inferType } from "@/bases/infer";
import { viewerLocale } from "../properties/date";
import type { NumberFormat } from "../properties/number";
import { propertyType } from "../properties/registry";
import type { PropertyTypeId } from "../properties/registry.types";
import type { FilterGroup, PropertyDTO, QueryResult, SortSpec, ViewDTO } from "../types";

type Prop = Pick<PropertyDTO, "id" | "type" | "name">;
type ViewLike = Pick<ViewDTO, "layout" | "group" | "sorts" | "filter" | "options">;

/** Property types people filter by, most likely first. */
const FILTER_RANK = ["status", "select", "person", "checkbox", "multi_select", "date"];

const filteredIds = (filter: FilterGroup | null | undefined): Set<string> =>
  new Set((filter?.conditions ?? []).flatMap((c) => ("conditions" in c ? [] : [c.property])));

/**
 * The property someone most likely wants to filter by: the one the view is grouped by, then
 * one it is sorted by when that is a choice, then the first status, select, person, checkbox,
 * multi-select or date property. Properties already filtered on are skipped.
 */
export function suggestFilterProperty<P extends Prop>(
  properties: P[],
  view: Pick<ViewLike, "group" | "sorts" | "filter"> | null | undefined,
): P | undefined {
  const used = filteredIds(view?.filter);
  const open = properties.filter((p) => p.type !== "button" && !used.has(p.id));
  const byId = (id: string | undefined) => (id ? open.find((p) => p.id === id) : undefined);
  const grouped = byId(view?.group?.propertyId);
  if (grouped) return grouped;
  for (const sort of view?.sorts ?? []) {
    const sorted = byId(sort.property);
    if (sorted && FILTER_RANK.includes(sorted.type)) return sorted;
  }
  for (const type of FILTER_RANK) {
    const match = open.find((p) => p.type === type);
    if (match) return match;
  }
  return undefined;
}

/**
 * The sort someone most likely adds next: soonest date first, then a priority, newest pages
 * first, status, and the title A to Z. Properties already sorted on are skipped, and the first
 * one left is the fallback.
 */
export function suggestSort(properties: Prop[], sorts: SortSpec[]): SortSpec | null {
  const used = new Set(sorts.map((s) => s.property));
  const open = properties.filter((p) => p.type !== "button" && !used.has(p.id));
  const pick = (test: (p: Prop) => boolean, direction: SortSpec["direction"]) => {
    const match = open.find(test);
    return match ? { property: match.id, direction } : null;
  };
  return (
    pick((p) => p.type === "date", "asc") ??
    pick((p) => p.type === "select" && /priorit/i.test(p.name), "asc") ??
    pick((p) => p.type === "created_time", "desc") ??
    pick((p) => p.type === "last_edited_time", "desc") ??
    pick((p) => p.type === "status", "asc") ??
    pick((p) => p.type === "title", "asc") ??
    pick(() => true, "asc")
  );
}

/**
 * What a new view chose for itself, in a few words, so the person knows without opening the
 * settings: "Grouped by Status", "Dates from Due date". Null when there is nothing to say.
 */
export function newViewNote(view: ViewLike, properties: Prop[]): string | null {
  const name = (id: string | undefined | null) =>
    id ? properties.find((p) => p.id === id)?.name : undefined;
  const options = view.options as Record<string, any>;
  switch (view.layout) {
    case "board": {
      const group = name(view.group?.propertyId);
      return group ? `Grouped by ${group}` : null;
    }
    case "calendar":
    case "timeline": {
      const date = name(options.dateProperty);
      return date ? `Dates from ${date}` : null;
    }
    case "map": {
      const place = name(options.placeProperty);
      return place ? `Places from ${place}` : null;
    }
    case "chart": {
      const axis = name(options.xAxis?.propertyId);
      return axis ? `Counting pages by ${axis}` : null;
    }
    case "feed":
      return view.sorts[0]?.direction === "desc" ? "Newest pages first" : null;
    default:
      return null;
  }
}

export type TypeSuggestion = { type: PropertyTypeId; config?: { format: NumberFormat } };

const EURO_REGIONS = new Set(
  "AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK".split(" "),
);
// Only the currencies the property's format menu offers.
const REGION_CURRENCY: Record<string, NumberFormat> = {
  US: "currency_usd",
  GB: "currency_gbp",
  JP: "currency_jpy",
};

const regionOf = (locale: string): string => {
  try {
    return new Intl.Locale(locale).maximize().region ?? "";
  } catch {
    return "";
  }
};

/** The money format a locale most likely means; pounds, as the templates use, otherwise. */
export function localeCurrency(locale: string = viewerLocale()): NumberFormat {
  const region = regionOf(locale);
  if (EURO_REGIONS.has(region)) return "currency_eur";
  return REGION_CURRENCY[region] ?? "currency_gbp";
}

/** The number format a typed value spells out ("45%", "$12", "€3,50"), or null for none. */
export function typedNumberFormat(text: string): NumberFormat | null {
  const s = text.trim();
  if (/\d\s*%$/.test(s)) return "percent";
  if (!/\d/.test(s)) return null;
  if (/(?:^|[^a-z])(?:ca|c)\$|\bcad\b/i.test(s)) return "currency_cad";
  if (/(?:^|[^a-z])(?:au|a)\$|\baud\b/i.test(s)) return "currency_aud";
  if (s.includes("£")) return "currency_gbp";
  if (s.includes("€")) return "currency_eur";
  if (s.includes("¥")) return "currency_jpy";
  if (s.includes("$")) return "currency_usd";
  return null;
}

/** "Showing as percent", "Showing as dollars": what a format change did, for its toast. */
export const NUMBER_FORMAT_NAMES: Partial<Record<NumberFormat, string>> = {
  percent: "percent",
  currency_gbp: "pounds",
  currency_usd: "dollars",
  currency_eur: "euros",
  currency_jpy: "yen",
  currency_cad: "Canadian dollars",
  currency_aud: "Australian dollars",
};

/**
 * Whether the view has loaded every row of its database: no filter, search, paging or date
 * window hides any, so "no other row has a value" and "every value fits" can be trusted.
 */
export function allRowsLoaded(view: {
  layout?: string;
  filter?: FilterGroup | null;
  search?: string | null;
  result: Pick<QueryResult, "nextCursor" | "groups" | "hiddenGroups"> | null;
}): boolean {
  const { result } = view;
  if (!result || result.nextCursor) return false;
  if (view.layout === "calendar" || view.layout === "timeline") return false;
  if (view.filter?.conditions?.length || view.search?.trim()) return false;
  if (result.hiddenGroups?.length) return false;
  return !(result.groups ?? []).some((g) => g.nextCursor);
}

const MONEY = "money";
const PERCENT = "percent";
type Kind = PropertyTypeId | typeof MONEY | typeof PERCENT;

/** Property names the database templates use, and close cousins, with the type they have. */
const EXACT: Record<string, Kind> = {};
const exact = (kind: Kind, names: string) => {
  for (const name of names.split(",")) EXACT[name.trim()] = kind;
};
exact(
  "person",
  "owner, owners, assignee, assignees, assigned to, account owner, attendees, hiring manager, interviewer, interviewers, reviewer, reviewers, approver, paid by, travellers, travelers, participants, people, host, organizer, organiser, dri",
);
exact(
  MONEY,
  "budget, price, cost, costs, amount, salary, expected salary, unit cost, value, revenue, fee, fees, spend, expense, expenses, income",
);
exact(
  PERCENT,
  "progress, probability, grade, current grade, weight, completion, percent, percentage",
);
exact(
  "url",
  "website, url, link, links, linkedin, course page, event page, job posting, recording, spec, homepage, site",
);
exact("email", "email, e-mail, email address, contact email, mail");
exact("phone", "phone, phone number, mobile, telephone, tel");
exact(
  "date",
  "due, due date, deadline, date, dates, start date, end date, start, end, applied on, close date, finished, started, follow-up, interview date, last contacted, last cooked, last restocked, publish date, review by, target date, birthday, date of birth, when, timeline, launch date, scheduled",
);
exact(
  "multi_select",
  "tags, labels, topics, skills, keywords, genre, genres, channel, channels, diet, days, environment, meal, task type",
);
exact(
  "select",
  "priority, category, type, kind, severity, quarter, size, effort, effort level, impact, confidence, difficulty, cuisine, industry, lead source, method, mood, term, work mode, level, tier, campaign, content type, need or want, health",
);
exact("status", "status, state, stage, phase");
exact(
  "checkbox",
  "done, complete, completed, archived, approved, paid, booked, packed, favorite, favourite, recurring, follow-up sent, active",
);
exact(
  "files",
  "files, file, attachments, attachment, assets, photo, photos, image, images, screenshot, screenshots, receipt, receipts, cv, resume, documents, logo, cover",
);
exact(
  "number",
  "quantity, qty, count, capacity, servings, credits, in stock, stock, reorder level, requests, registered, points, story points, estimate, hours, minutes, age, score, number",
);
exact("place", "address, venue, place");
exact("text", "notes, summary, description, comments, author, role, location");
exact("created_time", "created, created at, created time, created on, date created");
exact(
  "last_edited_time",
  "updated, updated at, last edited, last edited time, last updated, last modified, modified",
);
exact("created_by", "created by, reported by");
exact("last_edited_by", "last edited by, updated by, modified by");
exact("unique_id", "id");

/** Words in a name that give its type away, checked in this order. */
const KEYWORDS: [Kind, string][] = [
  ["email", "email e-mail"],
  ["phone", "phone mobile telephone"],
  ["url", "url urls link links website site homepage linkedin github twitter instagram"],
  ["date", "date dates deadline due birthday dob when start starts end ends scheduled"],
  [
    MONEY,
    "price prices cost costs budget amount salary revenue fee fees spend expense expenses income payment mrr arr",
  ],
  [PERCENT, "progress percent percentage % probability completion"],
  [
    "person",
    "owner owners assignee assignees assigned reviewer reviewers approver interviewer manager attendee attendees participant participants member members people who",
  ],
  [
    "files",
    "file files attachment attachments image images photo photos picture pictures screenshot screenshots receipt receipts document documents cv resume logo",
  ],
  ["place", "address venue"],
  ["status", "status state stage phase"],
  ["multi_select", "tags labels topics skills keywords genres channels platforms categories"],
  [
    "select",
    "priority category type kind level severity size tier quarter effort impact department",
  ],
  [
    "number",
    "count number qty quantity total points score estimate hours minutes min mins days weeks age rank #",
  ],
];

const CONTACT = new Set<Kind>(["email", "phone", "url"]);

const CURRENCY_HINTS: [RegExp, NumberFormat][] = [
  [/£|\bgbp\b|\bpounds?\b/, "currency_gbp"],
  [/€|\beur\b|\beuros?\b/, "currency_eur"],
  [/¥|\bjpy\b|\byen\b/, "currency_jpy"],
  [/\$|\busd\b|\bdollars?\b/, "currency_usd"],
];

const resolve = (kind: Kind, name: string, locale: string): TypeSuggestion => {
  if (kind === PERCENT) return { type: "number", config: { format: "percent" } };
  if (kind !== MONEY) return { type: kind };
  const named = CURRENCY_HINTS.find(([pattern]) => pattern.test(name))?.[1];
  return { type: "number", config: { format: named ?? localeCurrency(locale) } };
};

/**
 * The property type a name asks for: the names the database templates use first ("Owner" is a
 * person, "Budget" money, "Progress" a percent, "Due" a date), then giveaway words ("Launch
 * date", "Price per seat"), and anything phrased as a question ("Shipped?") is a checkbox.
 * Null when the name says nothing about its type.
 */
export function suggestPropertyType(
  name: string,
  locale: string = viewerLocale(),
): TypeSuggestion | null {
  const text = name.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return null;
  if (text.endsWith("?") || /^(is|has|have|can|should|did|was|were|needs?) /.test(text))
    return { type: "checkbox" };
  const known = EXACT[text] ?? EXACT[text.replace(/\s*\(.*\)$/, "")];
  if (known) return resolve(known, text, locale);
  const list = text.split(/[^a-z0-9%#$£€¥-]+/).filter(Boolean);
  const words = new Set(list);
  // A contact or link word names the type only as the name's noun ("Work email", "Support
  // phone number"), not as a modifier ("Email opens", "Mobile app", "Website traffic").
  const contact =
    /(?:^|[^a-z])(email|e-mail|phone|mobile|telephone)(?: (?:address|number|no))?$/.exec(
      text.replace(/\s*\(.*\)$/, ""),
    );
  if (contact) return { type: /mail/.test(contact[1]!) ? "email" : "phone" };
  if (
    /(?:^|[^a-z])(url|urls|link|links|website|site|homepage|linkedin|github|twitter|instagram)(?: (?:url|link|address))?$/.test(
      text.replace(/\s*\(.*\)$/, ""),
    )
  )
    return { type: "url" };
  if (/[£€¥$]/.test(text)) return resolve(MONEY, text, locale);
  // The last word is the thing ("Payment status" is a status, not money); any earlier word
  // is the fallback ("Price per seat").
  const matches = (kind: Kind, word: string) =>
    KEYWORDS.some(([k, keywords]) => k === kind && keywords.split(" ").includes(word));
  const lastWord = list[list.length - 1];
  if (lastWord)
    for (const [kind] of KEYWORDS)
      if (!CONTACT.has(kind) && matches(kind, lastWord)) return resolve(kind, text, locale);
  for (const [kind, keywords] of KEYWORDS)
    if (!CONTACT.has(kind) && keywords.split(" ").some((word) => words.has(word)))
      return resolve(kind, text, locale);
  if (/ (on|at)$/.test(text)) return { type: "date" };
  return null;
}

export type TypeFit = { type: PropertyTypeId; format?: NumberFormat; count: number };

/** Whether `text` converts to a value of `type` as it stands (a link, an email, a number…). */
export const fitsCore = (type: PropertyTypeId, text: string): boolean => {
  const core = propertyType(type);
  if (type === "url" || type === "email" || type === "phone") return core.validate(text, {}).ok;
  const parsed = core.parse(text, core.defaultConfig());
  return parsed !== undefined && parsed !== null;
};

/**
 * The type every non-empty value of a text column already is (dates, numbers, links, emails,
 * phones, yes/no), so the column can become it. Read the way imports read columns
 * (`inferType`), then checked against the parse the conversion runs, so no value is lost.
 */
export function fittingType(texts: string[]): TypeFit | null {
  const values = texts.map((t) => t.trim()).filter(Boolean);
  if (!values.length) return null;
  const inferred = inferType(values).type;
  let fit: Omit<TypeFit, "count"> | null = null;
  if (inferred === "percent") fit = { type: "number", format: "percent" };
  else if (inferred === "currency") {
    const formats = new Set(values.map((v) => typedNumberFormat(v)));
    const only = formats.size === 1 ? [...formats][0] : null;
    fit = only ? { type: "number", format: only } : { type: "number" };
  } else if (["number", "date", "email", "url", "phone", "checkbox"].includes(inferred))
    fit = { type: inferred as PropertyTypeId };
  const found = fit;
  if (!found || !values.every((v) => fitsCore(found.type, v))) return null;
  return { ...found, count: values.length };
}

/**
 * The people a person picker lists, in the order someone most likely wants: you, then the
 * people this property already names most often in the loaded rows, then everyone else as
 * they were.
 */
export function rankPeople<M extends { id: string }>(
  members: M[],
  meId: string | null | undefined,
  values: unknown[],
): M[] {
  const uses = new Map<string, number>();
  for (const value of values)
    if (Array.isArray(value))
      for (const id of new Set(value))
        if (typeof id === "string") uses.set(id, (uses.get(id) ?? 0) + 1);
  const rank = (m: M) => (m.id === meId ? Number.POSITIVE_INFINITY : (uses.get(m.id) ?? 0));
  return members
    .map((m, index) => ({ m, index, score: rank(m) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ m }) => m);
}
