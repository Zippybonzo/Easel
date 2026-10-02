import { aggregateRows } from "@/database/aggregate";
import { propertyType } from "@/database/properties/registry";
import type { LookupCtx } from "@/database/properties/registry.types";
import type {
  AggregationId,
  DatabaseDTO,
  FilterCondition,
  FilterGroup,
  GroupSpec,
  PropertyDTO,
  RowDTO,
  SortSpec,
  ViewDTO,
  ViewOptions,
} from "@/database/types";
import { type FValue, compileFormula, resultTypeName, runFormula } from "@/server/formulas";
import { propTypeMap, toFormulaValue } from "@/server/formulas/bridge";
import {
  type DatabaseTemplateView,
  ME,
  RELATION_REVERSE,
  RELATION_TO,
  ROLLUP_RELATION,
  ROLLUP_TARGET,
  type ResolvedTemplate,
  type TemplateCondition,
  type TemplateFilter,
  relationTarget,
  seedTitle,
  seedValue,
  splitRelation,
} from "./databases";

const TEMPLATE_KEYS = new Set([RELATION_TO, RELATION_REVERSE, ROLLUP_RELATION, ROLLUP_TARGET]);

export const cleanTemplateConfig = (config: Record<string, unknown> | undefined) =>
  Object.fromEntries(Object.entries(config ?? {}).filter(([key]) => !TEMPLATE_KEYS.has(key)));

const isCondition = (node: TemplateCondition | TemplateFilter): node is TemplateCondition =>
  (node as TemplateCondition).property !== undefined;

const OPTION_TYPES = new Set(["select", "status", "multi_select"]);

export function compileTemplateFilter(
  filter: TemplateFilter,
  props: ReadonlyMap<string, PropertyDTO>,
): FilterGroup | null {
  const conditions: (FilterCondition | FilterGroup)[] = [];
  for (const node of filter.conditions) {
    if (!isCondition(node)) {
      const nested = compileTemplateFilter(node, props);
      if (nested) conditions.push(nested);
      continue;
    }
    const prop = props.get(node.property);
    if (!prop) continue;
    const byName =
      OPTION_TYPES.has(prop.type) &&
      typeof node.value === "string" &&
      !node.operator.startsWith("group_");
    const option = byName ? prop.options?.find((o) => o.name === node.value) : undefined;
    conditions.push({
      property: prop.id,
      operator: node.operator,
      ...(node.value !== undefined ? { value: option ? option.id : node.value } : {}),
    });
  }
  return conditions.length ? { op: filter.op, conditions } : null;
}

export type TemplateViewConfig = {
  options: ViewOptions;
  filter: FilterGroup | null;
  sorts: SortSpec[];
  group: GroupSpec | null;
  visibleProperties: string[];
};

export function templateViewConfig(
  view: DatabaseTemplateView,
  props: ReadonlyMap<string, PropertyDTO>,
  everything: string[],
): TemplateViewConfig {
  const idOf = (name: string | undefined) => (name ? props.get(name)?.id : undefined);
  const ids = (names: string[]) => names.map(idOf).filter((id): id is string => !!id);
  const titleId = [...props.values()].find((p) => p.type === "title")?.id;
  const options: ViewOptions = { ...(view.options ?? {}) };
  if (view.date) options.dateProperty = idOf(view.date);
  if (view.aggregations) {
    const aggregations: Record<string, AggregationId> = {};
    for (const [name, agg] of Object.entries(view.aggregations)) {
      const id = idOf(name);
      if (id) aggregations[id] = agg;
    }
    options.aggregations = aggregations;
  }
  if (view.chart) {
    options.chartType = view.chart.type;
    options.xAxis = {
      propertyId: idOf(view.chart.x) ?? "",
      sortBy: "xAxis",
      direction: "asc",
      cumulative: false,
      limit: 20,
      ...(view.chart.bucket ? { bucket: view.chart.bucket } : {}),
    };
    options.yAxis = {
      aggregation: view.chart.aggregate ?? "count_all",
      ...(view.chart.of ? { propertyId: idOf(view.chart.of) } : {}),
    };
  }
  if (view.layout === "timeline" && view.properties)
    options.tablePropertyIds = ids(view.properties);
  const groupId = idOf(view.group?.property);
  return {
    options,
    filter: view.filter ? compileTemplateFilter(view.filter, props) : null,
    sorts: (view.sorts ?? [])
      .map((s) => ({ property: idOf(s.property) ?? "", direction: s.direction }))
      .filter((s) => s.property),
    group: groupId
      ? {
          propertyId: groupId,
          ...(view.group?.bucket ? { bucket: view.group.bucket } : {}),
          ...(view.group?.hideEmpty ? { hideEmpty: true } : {}),
        }
      : null,
    visibleProperties: view.properties
      ? [...(titleId ? [titleId] : []), ...ids(view.properties)]
      : everything,
  };
}

export type ParsedSeed = { value?: unknown; problem?: string };

export function parseTemplateValue(
  prop: Pick<PropertyDTO, "type" | "config" | "options" | "name">,
  text: string,
  userId: string,
  now: Date,
): ParsedSeed {
  const core = propertyType(prop.type);
  if (core.isComputed) return { problem: `${prop.name} is computed and cannot take a value` };
  if (prop.type === "person") {
    const parts = text.split(",").map((part) => part.trim());
    return parts.every((part) => part === ME)
      ? { value: [userId] }
      : { problem: `${prop.name} only accepts ${ME}` };
  }
  if (prop.type === "relation") return { problem: `${prop.name} is filled in from row titles` };
  const value = core.parse?.(
    seedValue(text, now),
    prop.config as never,
    {
      options: prop.options,
    } as never,
  );
  if (value === undefined) return { problem: `${prop.name} cannot read “${text}”` };
  const unknown = (Array.isArray(value) ? value : [value]).find(
    (v) => typeof v === "string" && v.startsWith("new:"),
  );
  if (OPTION_TYPES.has(prop.type) && unknown)
    return { problem: `${prop.name} has no option “${String(unknown).slice(4)}”` };
  return { value };
}

export type PreviewSource = {
  key: string;
  database: DatabaseDTO;
  rows: RowDTO[];
  templates: RowDTO[];
};

export type TemplatePreview = {
  sources: PreviewSource[];
  views: (ViewDTO & { sourceKey: string })[];
  pageRefs: Map<string, { id: string; title: string; icon: any }>;
  problems: string[];
};

const emojiIcon = (emoji: string | undefined) => (emoji ? { type: "emoji", emoji } : null);

export function buildTemplatePreview(
  resolved: ResolvedTemplate,
  { userId, userName = "Me", now = new Date() }: { userId: string; userName?: string; now?: Date },
): TemplatePreview {
  const problems: string[] = [];
  const dbId = (key: string) => `template:${key}`;
  const propsByKey = new Map<string, Map<string, PropertyDTO>>();
  const keyOfDb = new Map(resolved.sources.map((s) => [dbId(s.key), s.key]));

  for (const source of resolved.sources) {
    const databaseId = dbId(source.key);
    const props = new Map<string, PropertyDTO>();
    const add = (prop: Omit<PropertyDTO, "databaseId" | "sortIndex" | "hiddenByDefault">) => {
      if (props.has(prop.name)) problems.push(`${source.key}: ${prop.name} is defined twice`);
      props.set(prop.name, {
        ...prop,
        databaseId,
        sortIndex: (props.size + 1) * 1024,
        hiddenByDefault: false,
      });
    };
    add({ id: `${source.key}:title`, name: source.titleName, type: "title", config: {} });
    source.properties.forEach((p, index) => {
      const id = `${source.key}:${index}`;
      const target = relationTarget(p.config);
      add({
        id,
        name: p.name,
        type: p.type,
        config: {
          ...propertyType(p.type).defaultConfig(),
          ...cleanTemplateConfig(p.config),
          ...(target ? { targetDatabaseId: dbId(target) } : {}),
        },
        options: p.options?.map((o, i) => ({
          id: `${id}:${i}`,
          name: o.name,
          color: o.color ?? "default",
          sortIndex: (i + 1) * 1024,
          group: o.group ?? (p.type === "status" ? "todo" : null),
        })),
      });
    });
    propsByKey.set(source.key, props);
  }
  for (const source of resolved.sources) {
    const props = propsByKey.get(source.key)!;
    source.mirrors.forEach((mirror, index) =>
      props.set(mirror.name, {
        id: `${source.key}:mirror:${index}`,
        databaseId: dbId(source.key),
        name: mirror.name,
        type: "relation",
        config: {
          targetDatabaseId: dbId(mirror.from),
          twoWay: true,
          limit: "multiple",
          mirrorOf: mirror.via,
        },
        sortIndex: (props.size + 1) * 1024,
        hiddenByDefault: false,
      }),
    );
  }
  for (const source of resolved.sources) {
    const props = propsByKey.get(source.key)!;
    for (const spec of source.properties) {
      if (spec.type !== "rollup") continue;
      const prop = props.get(spec.name)!;
      const relationName = String(spec.config?.[ROLLUP_RELATION] ?? "");
      const targetName = String(spec.config?.[ROLLUP_TARGET] ?? "");
      const relation = props.get(relationName);
      const targetKey = relation ? keyOfDb.get(relation.config.targetDatabaseId) : undefined;
      const target = targetKey ? propsByKey.get(targetKey)?.get(targetName) : undefined;
      if (!relation || !target)
        problems.push(
          `${source.key}: rollup ${spec.name} cannot find ${relationName} → ${targetName}`,
        );
      prop.config = {
        ...prop.config,
        relationPropertyId: relation?.id ?? null,
        targetPropertyId: target?.id ?? null,
      };
    }
  }

  const users = new Map([[userId, { id: userId, name: userName, avatarUrl: null }]]);
  const pageRefs = new Map<string, { id: string; title: string; icon: any }>();
  const rowsByKey = new Map<string, RowDTO[]>();
  const titleIds = new Map<string, Map<string, string>>();
  const createdAt = new Date(now.getTime() - 3_600_000).toISOString();

  for (const source of resolved.sources) {
    const props = propsByKey.get(source.key)!;
    const titles = new Map<string, string>();
    const rows = source.rows.map((row, index): RowDTO => {
      const id = `${source.key}:row:${index}`;
      const title = seedTitle(row.title, now);
      titles.set(row.title, id);
      pageRefs.set(id, { id, title, icon: emojiIcon(row.icon) });
      const values: Record<string, unknown> = {
        [`${source.key}:title`]: [{ type: "text", text: title, styles: {} }],
      };
      for (const [name, text] of Object.entries(row.values ?? {})) {
        const prop = props.get(name);
        if (!prop) {
          problems.push(`${source.key}/${row.title}: no property ${name}`);
          continue;
        }
        if (prop.type === "relation") continue;
        const parsed = parseTemplateValue(prop, text, userId, now);
        if (parsed.problem) problems.push(`${source.key}/${row.title}: ${parsed.problem}`);
        else values[prop.id] = parsed.value;
      }
      for (const prop of props.values()) {
        if (prop.type === "created_time" || prop.type === "last_edited_time")
          values[prop.id] = createdAt;
        if (prop.type === "created_by" || prop.type === "last_edited_by")
          values[prop.id] = [userId];
        if (prop.type === "unique_id")
          values[prop.id] = { prefix: String(prop.config.prefix ?? ""), number: index + 1 };
        if (prop.type === "status" && values[prop.id] === undefined) {
          const first = prop.options?.find((o) => o.group === "todo") ?? prop.options?.[0];
          if (first) values[prop.id] = first.id;
        }
      }
      return {
        id,
        title,
        icon: emojiIcon(row.icon),
        sortIndex: (index + 1) * 1024,
        createdAt,
        createdBy: userId,
        lastEditedAt: createdAt,
        lastEditedBy: userId,
        archived: false,
        values,
      };
    });
    rowsByKey.set(source.key, rows);
    titleIds.set(source.key, titles);
  }

  for (const source of resolved.sources) {
    const props = propsByKey.get(source.key)!;
    const rows = rowsByKey.get(source.key)!;
    source.rows.forEach((row, index) => {
      for (const [name, text] of Object.entries(row.values ?? {})) {
        const prop = props.get(name);
        if (prop?.type !== "relation") continue;
        const targetKey = keyOfDb.get(prop.config.targetDatabaseId);
        const targets = targetKey ? titleIds.get(targetKey) : undefined;
        const ids: string[] = [];
        for (const title of splitRelation(text)) {
          const id = targets?.get(title);
          if (id) ids.push(id);
          else problems.push(`${source.key}/${row.title}: ${name} has no row “${title}”`);
        }
        if (prop.config.limit === "single" && ids.length > 1)
          problems.push(`${source.key}/${row.title}: ${name} links one row only`);
        rows[index]!.values[prop.id] = ids;
      }
    });
  }
  for (const source of resolved.sources) {
    const props = propsByKey.get(source.key)!;
    for (const mirror of props.values()) {
      const via = mirror.config.mirrorOf;
      if (typeof via !== "string") continue;
      const fromKey = keyOfDb.get(mirror.config.targetDatabaseId)!;
      const forward = propsByKey.get(fromKey)?.get(via);
      const rows = rowsByKey.get(source.key)!;
      for (const row of rows) row.values[mirror.id] = [];
      for (const from of rowsByKey.get(fromKey) ?? [])
        for (const id of (from.values[forward?.id ?? ""] as string[] | undefined) ?? [])
          (rows.find((r) => r.id === id)?.values[mirror.id] as string[] | undefined)?.push(from.id);
    }
  }

  const lookup: LookupCtx = { users, pages: pageRefs };
  const computeFormulas = (key: string) => {
    const props = [...propsByKey.get(key)!.values()];
    const types = propTypeMap(props);
    for (const prop of props) {
      if (prop.type !== "formula") continue;
      const compiled = compileFormula(String(prop.config.expression ?? ""), types);
      if (!compiled.ok) {
        problems.push(`${key}: formula ${prop.name}: ${compiled.error.message}`);
        continue;
      }
      prop.config.resultType = resultTypeName(compiled.compiled.resultType);
      for (const row of rowsByKey.get(key)!) {
        const inputs = new Map<string, FValue>();
        for (const p of props) inputs.set(p.name, toFormulaValue(p, row.values[p.id], lookup));
        const out = runFormula(compiled.compiled, { props: inputs, pageId: row.id, now });
        if (out.ok)
          row.values[prop.id] = out.value instanceof Date ? out.value.toISOString() : out.value;
        else problems.push(`${key}/${row.title}: formula ${prop.name}: ${out.error.message}`);
      }
    }
  };
  const computeRollups = (key: string) => {
    for (const prop of propsByKey.get(key)!.values()) {
      if (prop.type !== "rollup") continue;
      const relation = [...propsByKey.get(key)!.values()].find(
        (p) => p.id === prop.config.relationPropertyId,
      );
      const targetKey = relation ? keyOfDb.get(relation.config.targetDatabaseId) : undefined;
      const target = targetKey
        ? [...propsByKey.get(targetKey)!.values()].find(
            (p) => p.id === prop.config.targetPropertyId,
          )
        : undefined;
      if (!relation || !target || !targetKey) continue;
      const targetRows = rowsByKey.get(targetKey)!;
      for (const row of rowsByKey.get(key)!) {
        const linked = ((row.values[relation.id] as string[] | undefined) ?? [])
          .map((id) => targetRows.find((r) => r.id === id))
          .filter((r): r is RowDTO => !!r);
        row.values[prop.id] = linked.length
          ? aggregateRows(linked, target, prop.config.function as AggregationId, lookup)
          : null;
      }
    }
  };
  for (const source of resolved.sources) computeFormulas(source.key);
  for (const source of resolved.sources) computeRollups(source.key);
  for (const source of resolved.sources) computeFormulas(source.key);

  const views: TemplatePreview["views"] = [];
  const sources = resolved.sources.map((source): PreviewSource => {
    const props = propsByKey.get(source.key)!;
    const ordered = [...props.values()];
    const everything = ordered.map((p) => p.id);
    const own: ViewDTO[] = source.views.map((view, index) => {
      const config = templateViewConfig(view, props, everything);
      const group =
        config.group ??
        (view.layout === "board"
          ? (() => {
              const fallback =
                ordered.find((p) => p.type === "status") ??
                ordered.find((p) => p.type === "select");
              return fallback ? { propertyId: fallback.id } : null;
            })()
          : null);
      if (view.layout === "board" && !group)
        problems.push(`${source.key}: ${view.name} has nothing to group by`);
      if (
        (view.layout === "calendar" || view.layout === "timeline") &&
        !config.options.dateProperty
      )
        problems.push(`${source.key}: ${view.name} needs a date property`);
      return {
        id: `${source.key}:view:${index}`,
        databaseId: dbId(source.key),
        name: view.name,
        layout: view.layout,
        icon: view.icon ?? null,
        sortIndex: index,
        filter: config.filter,
        sorts: config.sorts,
        group,
        visibleProperties: config.visibleProperties,
        options: config.options,
        isDefault: index === 0 && source === resolved.sources[0],
        locked: false,
      };
    });
    views.push(...own.map((v) => ({ ...v, sourceKey: source.key })));
    const templates = source.pages.map(
      (page, index): RowDTO => ({
        id: `${source.key}:template:${index}`,
        title: page.title,
        icon: emojiIcon(page.icon),
        sortIndex: index,
        createdAt,
        archived: false,
        isTemplate: true,
        values: {},
      }),
    );
    return {
      key: source.key,
      database: {
        pageId: dbId(source.key),
        title: source.title,
        icon: emojiIcon(source.emoji ?? resolved.template.emoji),
        isInline: false,
        titlePropertyId: `${source.key}:title`,
        locked: true,
        properties: ordered,
        views: own,
      },
      rows: rowsByKey.get(source.key)!,
      templates,
    };
  });

  return { sources, views, pageRefs, problems };
}
