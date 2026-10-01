import { propertyType } from "@/database/properties/registry";
import { badRequest, notFound } from "@/lib/errors";
import {
  type DatabaseLayout,
  type DatabaseTemplate,
  type DatabaseTemplateSource,
  RELATION_TO,
  databaseTemplate,
} from "@/templates/databases";
import { eq } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { db } from "../db/client";
import { addNewSource } from "../db/queries/data-sources";
import { loadProperties } from "../db/queries/database";
import { createPage, requirePage, updatePage } from "../db/queries/pages";
import { createDatabase, createProperty } from "../db/queries/properties";
import { createRow } from "../db/queries/row-writes";
import { setPropertyValues } from "../db/queries/values";
import { createView, deleteView, updateView } from "../db/queries/views";
import { databases } from "../db/schema";
import { requirePermission } from "../permissions/resolve";
import { requireParentPermission } from "../permissions/targets";
import { requireEmptyTarget, seedValue, writeDocument } from "./apply";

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

const relationTarget = (config: Record<string, unknown> | undefined) =>
  typeof config?.[RELATION_TO] === "string" ? (config[RELATION_TO] as string) : null;

async function addProperties(
  databaseId: string,
  spec: DatabaseTemplateSource,
  actorId: string,
  wantRelations: boolean,
  ids: Map<string, string>,
) {
  for (const property of spec.properties) {
    const target = relationTarget(property.config);
    if (!!target !== wantRelations) continue;
    if (!target) {
      await createProperty({ databaseId, actorId, ...property });
      continue;
    }
    const targetDatabaseId = ids.get(target);
    if (!targetDatabaseId) continue;
    const { [RELATION_TO]: _, ...config } = property.config ?? {};
    await createProperty({
      databaseId,
      actorId,
      name: property.name,
      type: "relation",
      config: { ...config, targetDatabaseId },
    });
  }
}

async function addViews(
  databaseId: string,
  containerId: string,
  spec: DatabaseTemplateSource,
  actorId: string,
  name: (view: { name: string }) => string,
): Promise<string[]> {
  const made: string[] = [];
  for (const view of spec.views) {
    const created = await createView({
      databaseId,
      containerId,
      layout: view.layout,
      name: name(view),
      actorId,
    });
    made.push(created.id);
  }
  return made;
}

type SeededRows = Map<string, Map<string, string>>;

async function seed(
  databaseId: string,
  spec: DatabaseTemplateSource,
  actorId: string,
  rows: SeededRows,
) {
  const props = await loadProperties(databaseId);
  const byName = new Map(props.map((p) => [p.name, p]));
  const created = new Map<string, string>();
  for (const row of spec.rows ?? []) {
    const values: Record<string, unknown> = {};
    for (const [name, text] of Object.entries(row.values ?? {})) {
      const prop = byName.get(name);
      if (!prop || prop.type === "relation") continue;
      const parsed = propertyType(prop.type).parse?.(
        seedValue(text),
        prop.config as never,
        { options: prop.options } as never,
      );
      if (parsed !== undefined) values[prop.id] = parsed;
    }
    const made = await createRow({ databaseId, actorId, title: row.title, values });
    created.set(row.title, made.id);
  }
  rows.set(spec.key, created);
}

async function seedRelations(
  databaseId: string,
  spec: DatabaseTemplateSource,
  actorId: string,
  rows: SeededRows,
) {
  const relations = spec.properties.filter((p) => relationTarget(p.config));
  if (!relations.length) return;
  const props = await loadProperties(databaseId);
  const byName = new Map(props.map((p) => [p.name, p]));
  for (const row of spec.rows ?? []) {
    const patch: Record<string, unknown> = {};
    for (const property of relations) {
      const text = row.values?.[property.name];
      const prop = byName.get(property.name);
      const targets = rows.get(relationTarget(property.config)!);
      if (!text || !prop || !targets) continue;
      const ids = text
        .split(",")
        .map((title) => targets.get(title.trim()))
        .filter((id): id is string => !!id);
      if (ids.length) patch[prop.id] = ids;
    }
    const pageId = rows.get(spec.key)?.get(row.title);
    if (pageId && Object.keys(patch).length)
      await setPropertyValues(pageId, databaseId, patch, actorId, { skipAutomations: true });
  }
}

async function buildTemplate(
  template: DatabaseTemplate,
  databaseId: string,
  placeholderViewId: string,
  actorId: string,
): Promise<string> {
  const [own, ...rest] = template.sources;
  const ids = new Map<string, string>([[own.key, databaseId]]);
  for (const spec of rest) {
    const added = await addNewSource({
      containerId: databaseId,
      title: spec.title,
      icon: spec.emoji ? { type: "emoji", emoji: spec.emoji } : undefined,
      actorId,
      withDefaultProperties: false,
      withView: false,
    });
    ids.set(spec.key, added.sourceId);
  }
  for (const spec of template.sources)
    await addProperties(ids.get(spec.key)!, spec, actorId, false, ids);
  for (const spec of template.sources)
    await addProperties(ids.get(spec.key)!, spec, actorId, true, ids);

  const multi = rest.length > 0;
  const viewName = (spec: DatabaseTemplateSource) => (view: { name: string }) =>
    multi && spec.views.length === 1 ? spec.title : view.name;
  const [first] = await addViews(databaseId, databaseId, own, actorId, viewName(own));
  for (const spec of rest)
    await addViews(ids.get(spec.key)!, databaseId, spec, actorId, viewName(spec));
  await updateView(first!, { isDefault: true }, actorId);
  await deleteView(placeholderViewId, actorId);
  if (multi)
    await db()
      .update(databases)
      .set({ sourceTitle: own.title })
      .where(eq(databases.pageId, databaseId));

  const rows: SeededRows = new Map();
  for (const spec of template.sources) await seed(ids.get(spec.key)!, spec, actorId, rows);
  for (const spec of template.sources) await seedRelations(ids.get(spec.key)!, spec, actorId, rows);
  return first!;
}

export async function createDatabaseFromTemplate(
  user: SessionUser,
  target: DatabaseTarget,
  choice: { templateId: string } | { layout: DatabaseLayout },
  workspaceId: string | null = null,
): Promise<CreatedDatabase> {
  const template = "templateId" in choice ? databaseTemplate(choice.templateId) : null;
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
  const viewId = await buildTemplate(template, created.databaseId, created.viewId, user.id);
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
