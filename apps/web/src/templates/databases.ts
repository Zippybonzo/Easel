import {
  type DatabaseTemplate,
  type DatabaseTemplateCategory,
  type DatabaseTemplateFeature,
  type DatabaseTemplatePage,
  type DatabaseTemplateProperty,
  type DatabaseTemplateRow,
  type DatabaseTemplateSource,
  type DatabaseTemplateView,
  RELATION_REVERSE,
  RELATION_TO,
  type TemplateCondition,
  type TemplateFilter,
} from "./database-kit";
import { BUSINESS_TEMPLATES } from "./database-templates/business";
import { PERSONAL_TEMPLATES } from "./database-templates/personal";
import { SCHOOL_TEMPLATES } from "./database-templates/school";
import { WORK_TEMPLATES } from "./database-templates/work";

export * from "./database-kit";

export const DATABASE_TEMPLATE_CATEGORIES: { id: DatabaseTemplateCategory; label: string }[] = [
  { id: "projects", label: "Projects & tasks" },
  { id: "docs", label: "Docs & wikis" },
  { id: "meetings", label: "Meetings & events" },
  { id: "engineering", label: "Engineering" },
  { id: "marketing", label: "Marketing & sales" },
  { id: "people", label: "People & hiring" },
  { id: "school", label: "School" },
  { id: "personal", label: "Personal" },
  { id: "finance", label: "Finance & operations" },
];

export const DATABASE_TEMPLATES: DatabaseTemplate[] = [
  ...WORK_TEMPLATES,
  ...BUSINESS_TEMPLATES,
  ...SCHOOL_TEMPLATES,
  ...PERSONAL_TEMPLATES,
];

export const databaseTemplate = (id: string): DatabaseTemplate | undefined =>
  DATABASE_TEMPLATES.find((t) => t.id === id);

export const templateFeatures = (template: DatabaseTemplate): DatabaseTemplateFeature[] =>
  template.features ?? [];

export function normaliseFeatures(
  template: DatabaseTemplate,
  ids?: Iterable<string> | null,
): string[] {
  const all = templateFeatures(template);
  const wanted = new Set(ids ?? all.filter((f) => f.on).map((f) => f.id));
  let kept = all.filter((f) => wanted.has(f.id));
  for (;;) {
    const on = new Set(kept.map((f) => f.id));
    const next = kept.filter((f) => (f.requires ?? []).every((id) => on.has(id)));
    if (next.length === kept.length) break;
    kept = next;
  }
  return kept.map((f) => f.id);
}

export const defaultFeatures = (template: DatabaseTemplate): string[] =>
  normaliseFeatures(template);

export function toggleFeature(template: DatabaseTemplate, current: string[], id: string): string[] {
  const all = templateFeatures(template);
  const on = new Set(current);
  if (on.has(id)) {
    on.delete(id);
    for (let changed = true; changed; ) {
      changed = false;
      for (const f of all)
        if (on.has(f.id) && (f.requires ?? []).some((r) => !on.has(r))) {
          on.delete(f.id);
          changed = true;
        }
    }
  } else {
    const add = (featureId: string) => {
      if (on.has(featureId)) return;
      on.add(featureId);
      for (const r of all.find((f) => f.id === featureId)?.requires ?? []) add(r);
    };
    add(id);
  }
  return normaliseFeatures(template, on);
}

export type ResolvedProperty = Omit<DatabaseTemplateProperty, "expression"> & {
  feature?: string;
};

export type ResolvedSource = {
  key: string;
  title: string;
  emoji?: string;
  titleName: string;
  properties: ResolvedProperty[];
  /** Names of the two-way relation columns other sources add to this one. */
  mirrors: { name: string; from: string; via: string }[];
  views: DatabaseTemplateView[];
  rows: (DatabaseTemplateRow & { values: Record<string, string> })[];
  pages: (DatabaseTemplatePage & { values: Record<string, string> })[];
};

export type ResolvedTemplate = {
  template: DatabaseTemplate;
  features: string[];
  sources: [ResolvedSource, ...ResolvedSource[]];
};

export const relationTarget = (config: Record<string, unknown> | undefined): string | null =>
  typeof config?.[RELATION_TO] === "string" ? (config[RELATION_TO] as string) : null;

export const reverseName = (
  property: Pick<DatabaseTemplateProperty, "config">,
  from: Pick<DatabaseTemplateSource, "title">,
): string =>
  typeof property.config?.[RELATION_REVERSE] === "string"
    ? (property.config[RELATION_REVERSE] as string)
    : from.title;

const isCondition = (node: TemplateCondition | TemplateFilter): node is TemplateCondition =>
  (node as TemplateCondition).property !== undefined;

function pruneFilter(filter: TemplateFilter, present: ReadonlySet<string>): TemplateFilter | null {
  const conditions = filter.conditions
    .map((node) =>
      isCondition(node) ? (present.has(node.property) ? node : null) : pruneFilter(node, present),
    )
    .filter((node): node is TemplateCondition | TemplateFilter => node !== null);
  return conditions.length ? { ...filter, conditions } : null;
}

function resolveView(
  view: DatabaseTemplateView,
  present: ReadonlySet<string>,
  features: ReadonlySet<string>,
): DatabaseTemplateView | null {
  if ((view.requires ?? []).some((id) => !features.has(id))) return null;
  if (view.layout === "board" && view.group && !present.has(view.group.property)) return null;
  if ((view.layout === "calendar" || view.layout === "timeline") && view.date)
    if (!present.has(view.date)) return null;
  if (view.chart && (!present.has(view.chart.x) || (view.chart.of && !present.has(view.chart.of))))
    return null;
  const { filter, sorts, group, properties, aggregations, ...rest } = view;
  const out: DatabaseTemplateView = { ...rest };
  const pruned = filter ? pruneFilter(filter, present) : null;
  if (pruned) out.filter = pruned;
  if (sorts) out.sorts = sorts.filter((s) => present.has(s.property));
  if (group && present.has(group.property)) out.group = group;
  if (properties) out.properties = properties.filter((name) => present.has(name));
  if (aggregations)
    out.aggregations = Object.fromEntries(
      Object.entries(aggregations).filter(([name]) => present.has(name)),
    );
  return out;
}

const keepValues = (values: Record<string, string> | undefined, present: ReadonlySet<string>) =>
  Object.fromEntries(Object.entries(values ?? {}).filter(([name]) => present.has(name)));

export function resolveDatabaseTemplate(
  template: DatabaseTemplate,
  featureIds?: Iterable<string> | null,
): ResolvedTemplate {
  const features = normaliseFeatures(template, featureIds);
  const on = new Set(features);
  const firstKey = template.sources[0].key;
  const enabled = templateFeatures(template).filter((f) => on.has(f.id));

  const mirrors = new Map<string, ResolvedSource["mirrors"]>();
  const ownProperties = new Map<string, (DatabaseTemplateProperty & { feature?: string })[]>();
  for (const source of template.sources) {
    const props: (DatabaseTemplateProperty & { feature?: string })[] = [...source.properties];
    for (const f of enabled)
      if ((f.source ?? firstKey) === source.key)
        props.push(...f.properties.map((p) => ({ ...p, feature: f.id })));
    ownProperties.set(source.key, props);
  }
  for (const source of template.sources)
    for (const prop of ownProperties.get(source.key) ?? []) {
      const target = relationTarget(prop.config);
      if (!target) continue;
      const list = mirrors.get(target) ?? [];
      list.push({ name: reverseName(prop, source), from: source.key, via: prop.name });
      mirrors.set(target, list);
    }

  const sources = template.sources.map((source): ResolvedSource => {
    const titleName = source.titleName ?? "Name";
    const props = ownProperties.get(source.key) ?? [];
    const sourceMirrors = mirrors.get(source.key) ?? [];
    const present = new Set([
      titleName,
      ...props.map((p) => p.name),
      ...sourceMirrors.map((m) => m.name),
    ]);
    const properties = props.map(({ expression, ...prop }): ResolvedProperty => {
      if (!expression) return prop;
      return { ...prop, config: { ...prop.config, expression: expression(present) } };
    });

    const rows = (source.rows ?? []).map((row) => ({ ...row, values: { ...row.values } }));
    for (const f of enabled) {
      if ((f.source ?? firstKey) !== source.key) continue;
      for (const [name, values] of Object.entries(f.samples ?? {}))
        values.forEach((value, index) => {
          const row = rows[index];
          if (row && value !== null && value !== "") row.values[name] = value;
        });
    }

    return {
      key: source.key,
      title: source.title,
      emoji: source.emoji,
      titleName,
      properties,
      mirrors: sourceMirrors,
      views: source.views
        .map((view) => resolveView(view, present, on))
        .filter((view): view is DatabaseTemplateView => view !== null),
      rows: rows.map((row) => ({ ...row, values: keepValues(row.values, present) })),
      pages: (source.pages ?? []).map((page) => ({
        ...page,
        values: keepValues(page.values, present),
      })),
    };
  }) as ResolvedTemplate["sources"];

  return { template, features, sources };
}

const DAY_TOKEN = /^([+-]\d+)d(?:\s+(\d{1,2}):(\d{2}))?$/;

const shiftDays = (now: Date, days: number) => {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() + days);
  return date;
};

export function seedDate(token: string, now: Date = new Date()): string {
  const match = DAY_TOKEN.exec(token.trim());
  if (!match) return token;
  const day = shiftDays(now, Number(match[1])).toISOString().slice(0, 10);
  if (!match[2]) return day;
  return `${day}T${match[2].padStart(2, "0")}:${match[3]}:00`;
}

export const seedValue = (text: string, now: Date = new Date()): string =>
  text
    .split(/\s*->\s*/)
    .map((part) => seedDate(part, now))
    .join(" -> ");

const TITLE_DAY = /\{([+-]\d+)d\}/g;

export const seedTitle = (title: string, now: Date = new Date()): string =>
  title.replace(TITLE_DAY, (_, days: string) =>
    shiftDays(now, Number(days)).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }),
  );

export const ME = "@me";

export const splitRelation = (text: string): string[] =>
  text
    .split(text.includes("|") ? "|" : ",")
    .map((part) => part.trim())
    .filter(Boolean);

export function templateMatches(template: DatabaseTemplate, needle: string): boolean {
  const q = needle.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    template.name,
    template.description,
    ...(template.keywords ?? []),
    ...template.sources.map((s) => s.title),
    ...templateFeatures(template).map((f) => f.label),
  ]
    .join(" ")
    .toLowerCase();
  return q.split(/\s+/).every((word) => haystack.includes(word));
}
