import type { PropertyDTO } from "@/database/types";
import { badRequest, notFound } from "@/lib/errors";
import {
  cleanTemplateConfig,
  parseTemplateValue,
  templateViewConfig,
} from "@/templates/database-preview";
import {
  type DatabaseLayout,
  type DatabaseTemplate,
  RELATION_REVERSE,
  ROLLUP_RELATION,
  ROLLUP_TARGET,
  type ResolvedProperty,
  type ResolvedSource,
  type ResolvedTemplate,
  databaseTemplate,
  relationTarget,
  resolveDatabaseTemplate,
  seedTitle,
  splitRelation,
} from "@/templates/databases";
import { eq } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { db } from "../db/client";
import { addNewSource } from "../db/queries/data-sources";
import { loadProperties } from "../db/queries/database";
import { createPage, requirePage, updatePage } from "../db/queries/pages";
import { createDatabase, createProperty, updateProperty } from "../db/queries/properties";
import { recomputeDatabase } from "../db/queries/recompute";
import { createRow } from "../db/queries/row-writes";
import { setPropertyValues } from "../db/queries/values";
import { createView, deleteView, updateView } from "../db/queries/views";
import { databases, pages } from "../db/schema";
import { compileFormula, resultTypeName } from "../formulas";
import { propTypeMap } from "../formulas/bridge";
import { requirePermission } from "../permissions/resolve";
import { requireParentPermission } from "../permissions/targets";
import { requireEmptyTarget, writeDocument } from "./apply";

export type DatabaseTarget =
  | { pageId: string }
  | { parentType: "teamspace" | "page" | "workspace_private"; parentId: string | null };

export type CreatedDatabase = { pageId: string; databaseId: string; viewId: string };

type Placed = {
  pageId?: string;
  parentType: "teamspace" | "page" | "workspace_private";
  parentId: string | null;
  workspaceId: string;
  title: string;
  hasIcon: boolean;
};

async function place(user: SessionUser, target: DatabaseTarget, workspaceId: string | null) {
  if ("pageId" in target) {
    const page = await requireEmptyTarget(user, target.pageId);
    if (page.databaseId || page.parentType === "database")
      throw badRequest("A row cannot become a database");
    if (!page.workspaceId) throw badRequest("The page does not belong to a workspace");
    return {
      pageId: page.id,
      parentType: page.parentType as Placed["parentType"],
      parentId: page.parentId,
      workspaceId: page.workspaceId,
      title: page.title,
      hasIcon: !!page.iconJson,
    } satisfies Placed;
  }
  const access = await requireParentPermission(
    user,
    target.parentType,
    target.parentId,
    "edit",
    workspaceId,
  );
  return {
    parentType: target.parentType,
    parentId: target.parentId,
    workspaceId: access.workspaceId,
    title: "",
    hasIcon: false,
  } satisfies Placed;
}

type Built = {
  ids: Map<string, string>;
  props: Map<string, Map<string, PropertyDTO>>;
};

const kindOf = (property: ResolvedProperty) =>
  relationTarget(property.config)
    ? 1
    : property.type === "formula"
      ? 2
      : property.type === "rollup"
        ? 3
        : 0;

async function refreshProps(built: Built, key: string) {
  const list = await loadProperties(built.ids.get(key)!);
  built.props.set(key, new Map(list.map((p) => [p.name, p])));
  return built.props.get(key)!;
}

async function addProperties(resolved: ResolvedTemplate, built: Built, actorId: string) {
  for (const source of resolved.sources) {
    const props = await refreshProps(built, source.key);
    const title = [...props.values()].find((p) => p.type === "title");
    if (title && title.name !== source.titleName)
      await updateProperty(title.id, { name: source.titleName }, actorId);
  }

  const order = (source: ResolvedSource, property: ResolvedProperty) =>
    (source.properties.indexOf(property) + 2) * 1024;

  for (const kind of [0, 1, 2, 3]) {
    for (const source of resolved.sources) {
      const databaseId = built.ids.get(source.key)!;
      for (const property of source.properties) {
        if (kindOf(property) !== kind) continue;
        const sortIndex = order(source, property);
        if (kind === 0) {
          const created = await createProperty({
            databaseId,
            actorId,
            name: property.name,
            type: property.type,
            config: cleanTemplateConfig(property.config),
            options: property.options,
            sortIndex,
          });
          const first = created.options?.find((o) => o.group === "todo") ?? created.options?.[0];
          if (created.type === "status" && first)
            await updateProperty(created.id, { config: { defaultOptionId: first.id } }, actorId);
        } else if (kind === 1) {
          const targetKey = relationTarget(property.config)!;
          const targetDatabaseId = built.ids.get(targetKey);
          if (!targetDatabaseId) continue;
          const created = await createProperty({
            databaseId,
            actorId,
            name: property.name,
            type: "relation",
            config: { ...cleanTemplateConfig(property.config), targetDatabaseId },
            sortIndex,
          });
          const mirrorId = created.config?.syncedPropertyId;
          const mirrorName =
            typeof property.config?.[RELATION_REVERSE] === "string"
              ? (property.config[RELATION_REVERSE] as string)
              : source.title;
          if (typeof mirrorId === "string")
            await updateProperty(mirrorId, { name: mirrorName }, actorId);
        } else if (kind === 2) {
          const own = await refreshProps(built, source.key);
          const expression = String(property.config?.expression ?? "");
          const compiled = compileFormula(expression, propTypeMap([...own.values()]));
          await createProperty({
            databaseId,
            actorId,
            name: property.name,
            type: "formula",
            config: {
              ...cleanTemplateConfig(property.config),
              expression,
              resultType: compiled.ok ? resultTypeName(compiled.compiled.resultType) : "null",
            },
            sortIndex,
          });
        } else {
          const own = await refreshProps(built, source.key);
          const via = own.get(String(property.config?.[ROLLUP_RELATION] ?? ""));
          const targetKey = [...built.ids].find(
            ([, id]) => id === via?.config?.targetDatabaseId,
          )?.[0];
          const target = targetKey
            ? (await refreshProps(built, targetKey)).get(String(property.config?.[ROLLUP_TARGET]))
            : undefined;
          if (!via || !target) continue;
          await createProperty({
            databaseId,
            actorId,
            name: property.name,
            type: "rollup",
            config: {
              ...cleanTemplateConfig(property.config),
              relationPropertyId: via.id,
              targetPropertyId: target.id,
            },
            sortIndex,
          });
        }
      }
    }
  }
  for (const source of resolved.sources) await refreshProps(built, source.key);
}

async function addViews(
  source: ResolvedSource,
  containerId: string,
  built: Built,
  actorId: string,
): Promise<string[]> {
  const databaseId = built.ids.get(source.key)!;
  const props = built.props.get(source.key)!;
  const titleId = [...props.values()].find((p) => p.type === "title")?.id;
  const everything = [
    ...(titleId ? [titleId] : []),
    ...[...source.properties, ...source.mirrors].map((p) => props.get(p.name)?.id),
  ].filter((id): id is string => !!id);

  const made: string[] = [];
  for (const view of source.views) {
    const config = templateViewConfig(view, props, everything);
    const created = await createView({
      databaseId,
      containerId,
      layout: view.layout,
      name: view.name,
      actorId,
      options: config.options,
    });
    await updateView(
      created.id,
      {
        ...(view.icon ? { icon: view.icon } : {}),
        ...(config.filter ? { filter: config.filter } : {}),
        ...(config.sorts.length ? { sorts: config.sorts } : {}),
        ...(config.group ? { group: config.group } : {}),
        visibleProperties: config.visibleProperties,
      },
      actorId,
    );
    made.push(created.id);
  }
  return made;
}

function seedValues(
  values: Record<string, string> | undefined,
  props: Map<string, PropertyDTO>,
  actorId: string,
  now: Date,
) {
  const out: Record<string, unknown> = {};
  for (const [name, text] of Object.entries(values ?? {})) {
    const prop = props.get(name);
    if (!prop || prop.type === "relation") continue;
    const parsed = parseTemplateValue(prop, text, actorId, now);
    if (parsed.value !== undefined) out[prop.id] = parsed.value;
  }
  return out;
}

async function setIcon(pageId: string, emoji: string | undefined) {
  if (!emoji) return;
  await db()
    .update(pages)
    .set({ iconJson: { type: "emoji", emoji } })
    .where(eq(pages.id, pageId));
}

async function seedRows(resolved: ResolvedTemplate, built: Built, user: SessionUser) {
  const now = new Date();
  const created = new Map<string, Map<string, string>>();
  for (const source of resolved.sources) {
    const databaseId = built.ids.get(source.key)!;
    const props = built.props.get(source.key)!;
    const titles = new Map<string, string>();
    for (const row of source.rows) {
      const made = await createRow({
        databaseId,
        actorId: user.id,
        title: seedTitle(row.title, now),
        values: seedValues(row.values, props, user.id, now),
        skipAutomations: true,
      });
      titles.set(row.title, made.id);
      await setIcon(made.id, row.icon);
      if (row.body?.length) await writeDocument(user, made.id, row.body);
    }
    for (const page of source.pages) {
      const made = await createRow({
        databaseId,
        actorId: user.id,
        title: page.title,
        values: seedValues(page.values, props, user.id, now),
        isTemplate: true,
      });
      await setIcon(made.id, page.icon);
      await writeDocument(user, made.id, page.body);
    }
    created.set(source.key, titles);
  }

  for (const source of resolved.sources) {
    const databaseId = built.ids.get(source.key)!;
    const props = built.props.get(source.key)!;
    for (const row of source.rows) {
      const patch: Record<string, unknown> = {};
      for (const [name, text] of Object.entries(row.values ?? {})) {
        const prop = props.get(name);
        if (prop?.type !== "relation") continue;
        const targetKey = [...built.ids].find(
          ([, id]) => id === prop.config?.targetDatabaseId,
        )?.[0];
        const targets = targetKey ? created.get(targetKey) : undefined;
        const ids = splitRelation(text)
          .map((title) => targets?.get(title))
          .filter((id): id is string => !!id);
        if (ids.length) patch[prop.id] = prop.config?.limit === "single" ? ids.slice(0, 1) : ids;
      }
      const pageId = created.get(source.key)?.get(row.title);
      if (pageId && Object.keys(patch).length)
        await setPropertyValues(pageId, databaseId, patch, user.id, { skipAutomations: true });
    }
  }

  const computed = resolved.sources.filter((s) =>
    s.properties.some((p) => p.type === "formula" || p.type === "rollup"),
  );
  const ordered = [
    ...computed.filter((s) => !s.properties.some((p) => p.type === "rollup")),
    ...computed.filter((s) => s.properties.some((p) => p.type === "rollup")),
  ];
  for (const source of ordered) await recomputeDatabase(built.ids.get(source.key)!);
}

async function buildTemplate(
  resolved: ResolvedTemplate,
  databaseId: string,
  placeholderViewId: string,
  user: SessionUser,
): Promise<string> {
  const actorId = user.id;
  const [own, ...rest] = resolved.sources;
  const built: Built = { ids: new Map([[own.key, databaseId]]), props: new Map() };
  for (const spec of rest) {
    const added = await addNewSource({
      containerId: databaseId,
      title: spec.title,
      icon: spec.emoji ? { type: "emoji", emoji: spec.emoji } : undefined,
      actorId,
      withDefaultProperties: false,
      withView: false,
    });
    built.ids.set(spec.key, added.sourceId);
  }
  await addProperties(resolved, built, actorId);

  const [first] = await addViews(own, databaseId, built, actorId);
  for (const spec of rest) await addViews(spec, databaseId, built, actorId);
  await updateView(first!, { isDefault: true }, actorId);
  await deleteView(placeholderViewId, actorId);
  if (rest.length)
    await db()
      .update(databases)
      .set({ sourceTitle: own.title })
      .where(eq(databases.pageId, databaseId));

  await seedRows(resolved, built, user);
  return first!;
}

export async function createDatabaseFromTemplate(
  user: SessionUser,
  target: DatabaseTarget,
  choice:
    | { templateId: string; features?: string[] }
    /** A spec built on the fly (the AI draft), already validated by whoever made it. */
    | { template: DatabaseTemplate }
    | { layout: DatabaseLayout },
  workspaceId: string | null = null,
): Promise<CreatedDatabase> {
  const template =
    "template" in choice
      ? choice.template
      : "templateId" in choice
        ? databaseTemplate(choice.templateId)
        : null;
  if ("templateId" in choice && !template) throw notFound("Template not found");
  const placed = await place(user, target, workspaceId);
  const created = await createDatabase({
    pageId: placed.pageId,
    parentType: placed.parentType,
    parentId: placed.parentId,
    title: placed.title || template?.name || "Untitled",
    actorId: user.id,
    workspaceId: placed.workspaceId,
    layout: template ? "table" : (choice as { layout: DatabaseLayout }).layout,
    withDefaultProperties: !template,
  });
  const patch: Parameters<typeof updatePage>[1] = {};
  if (template && !placed.title.trim()) patch.title = template.name;
  if (template && !placed.hasIcon) patch.icon = { type: "emoji", emoji: template.emoji };
  if (Object.keys(patch).length) await updatePage(created.databaseId, patch, user.id);
  if (!template) return { pageId: created.databaseId, ...created };
  const features = "features" in choice ? choice.features : undefined;
  const resolved = resolveDatabaseTemplate(template, features);
  const viewId = await buildTemplate(resolved, created.databaseId, created.viewId, user);
  return { pageId: created.databaseId, databaseId: created.databaseId, viewId };
}

export async function linkExistingDatabase(
  user: SessionUser,
  target: DatabaseTarget,
  sourceId: string,
  workspaceId: string | null = null,
): Promise<{ pageId: string; databaseId: string }> {
  await requirePermission(user, sourceId, "view");
  const source = await requirePage(sourceId);
  if (source.kind !== "database" || source.archived) throw notFound("Database not found");
  const placed = await place(user, target, workspaceId);
  if (placed.workspaceId !== source.workspaceId) throw notFound("Database not found");
  const pageId =
    placed.pageId ??
    (
      await createPage({
        parentType: placed.parentType,
        parentId: placed.parentId,
        title: source.title,
        actorId: user.id,
        workspaceId: placed.workspaceId,
      })
    ).id;
  await writeDocument(user, pageId, [
    { type: "linkedDatabase", props: { databaseId: sourceId, viewId: "", title: source.title } },
    { type: "paragraph", content: [] },
  ]);
  if (placed.pageId && !placed.title.trim())
    await updatePage(pageId, { title: source.title }, user.id);
  return { pageId, databaseId: sourceId };
}
