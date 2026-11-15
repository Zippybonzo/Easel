import { propertyType } from "@/database/properties/registry";
import { EASEL_BLOCK_SCHEMA, normaliseBlocks } from "@/lib/block-schema";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { firstLineOf } from "@/lib/page-title";
import { nowIso } from "@/lib/time";
import { DATABASE_REF_PREFIX, PAGE_REF_PREFIX, builtInTemplate } from "@/templates";
import type {
  BuiltInTemplate,
  TemplateBlock,
  TemplateDatabase,
  TemplateLayout,
  TemplatePage,
} from "@/templates";
import { seedValue } from "@/templates/databases";
import { isEmptyDocument } from "@/templates/empty";
import { eq } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { db } from "../db/client";
import { loadProperties, loadViews } from "../db/queries/database";
import { createPage, duplicatePage, requirePage, updatePage } from "../db/queries/pages";
import { createDatabase, createProperty } from "../db/queries/properties";
import { createRow } from "../db/queries/row-writes";
import { createView, updateView } from "../db/queries/views";
import { pageDocuments, pages } from "../db/schema";
import { forceSnapshot, replaceDocument } from "../durable-objects/client";
import { blocksToPlainText } from "../durable-objects/yjs-blocks";
import { syncPageFileRefs } from "../files";
import { requirePermission } from "../permissions/resolve";
import { activeRoleIn } from "../permissions/targets";
import { enqueue } from "../queue/producer";
import { isPageTemplate, pageSnapshot } from "./queries";

type Target = Awaited<ReturnType<typeof requirePage>>;

export type AppliedTemplate = { pageId: string; databaseIds: string[] };

type DocumentWriter = (user: SessionUser, pageId: string, blocks: unknown[]) => Promise<void>;

export async function requireEmptyTarget(user: SessionUser, pageId: string): Promise<Target> {
  await requirePermission(user, pageId, "edit");
  const page = await requirePage(pageId);
  if (page.archived) throw badRequest("This page is in the trash");
  if (page.kind !== "page") throw badRequest("Templates can only be applied to pages");
  if (page.locked) throw forbidden("This page is locked");
  // What was typed in the last couple of seconds is still in the page's Durable Object, not
  // yet in D1: without this the page can look empty and the template would replace the text.
  await forceSnapshot(pageId).catch(() => {});
  if (!isEmptyDocument(await pageSnapshot(pageId)))
    throw conflict("Templates can only be applied to an empty page");
  return page;
}

async function seedRows(databaseId: string, spec: TemplateDatabase, actorId: string) {
  if (!spec.rows?.length) return;
  const props = await loadProperties(databaseId);
  const byName = new Map(props.map((p) => [p.name, p]));
  for (const row of spec.rows) {
    const values: Record<string, unknown> = {};
    for (const [name, text] of Object.entries(row.values ?? {})) {
      const prop = byName.get(name);
      if (!prop) continue;
      const parsed = propertyType(prop.type).parse?.(
        seedValue(text),
        prop.config as never,
        {
          options: prop.options,
        } as never,
      );
      if (parsed !== undefined) values[prop.id] = parsed;
    }
    const created = await createRow({ databaseId, actorId, title: row.title, values });
    if (row.icon || row.cover)
      await updatePage(
        created.id,
        {
          ...(row.icon ? { icon: { type: "emoji", emoji: row.icon } } : {}),
          ...(row.cover ? { cover: { type: "gradient", id: row.cover } } : {}),
        },
        actorId,
      );
  }
}

async function buildDatabase(
  spec: TemplateDatabase,
  parentPageId: string,
  workspaceId: string,
  actorId: string,
): Promise<{ databaseId: string; viewId: string }> {
  const created = await createDatabase({
    parentType: "page",
    parentId: parentPageId,
    title: spec.title,
    actorId,
    workspaceId,
    isInline: true,
    layout: "table",
    withDefaultProperties: false,
  });
  for (const property of spec.properties)
    await createProperty({ databaseId: created.databaseId, actorId, ...property });

  const wanted: { name?: string; layout: TemplateLayout }[] = [
    { layout: spec.layout },
    ...(spec.extraViews ?? []),
  ];
  const made = new Map<TemplateLayout, string>([["table", created.viewId]]);
  for (const view of wanted) {
    if (made.has(view.layout)) continue;
    const { id } = await createView({
      databaseId: created.databaseId,
      layout: view.layout,
      name: view.name,
      actorId,
    });
    made.set(view.layout, id);
  }
  await seedRows(created.databaseId, spec, actorId);
  const viewId = made.get(spec.layout) ?? created.viewId;
  if (spec.viewOptions) await updateView(viewId, { options: spec.viewOptions as any }, actorId);
  return { databaseId: created.databaseId, viewId };
}

function resolveRefs(
  blocks: TemplateBlock[],
  built: Map<string, { databaseId: string; viewId: string }>,
  pageIds: Map<string, string> = new Map(),
): TemplateBlock[] {
  return blocks.map((block) => {
    let props = block.props;
    if (block.type === "childDatabase") {
      const key = String(props?.databaseId ?? "");
      const ref = key.startsWith(DATABASE_REF_PREFIX)
        ? built.get(key.slice(DATABASE_REF_PREFIX.length))
        : undefined;
      if (ref) props = { ...props, databaseId: ref.databaseId, viewId: ref.viewId };
    }
    if (block.type === "childPage") {
      const key = String(props?.pageId ?? "");
      const id = key.startsWith(PAGE_REF_PREFIX)
        ? pageIds.get(key.slice(PAGE_REF_PREFIX.length))
        : key.startsWith(DATABASE_REF_PREFIX)
          ? built.get(key.slice(DATABASE_REF_PREFIX.length))?.databaseId
          : undefined;
      if (id) props = { ...props, pageId: id };
    }
    return {
      ...block,
      ...(props ? { props } : {}),
      ...(block.children ? { children: resolveRefs(block.children, built, pageIds) } : {}),
    };
  });
}

async function buildSubPages(
  user: SessionUser,
  specs: TemplatePage[],
  parentId: string,
  workspaceId: string,
  write: DocumentWriter,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const spec of specs) {
    const page = await createPage({
      parentType: "page",
      parentId,
      workspaceId,
      title: spec.title,
      icon: spec.emoji ? { type: "emoji", emoji: spec.emoji } : null,
      actorId: user.id,
    });
    if (spec.blocks?.length) await write(user, page.id, spec.blocks);
    ids.set(spec.key, page.id);
  }
  return ids;
}

export async function writeDocument(user: SessionUser, pageId: string, blocks: unknown[]) {
  const normalised = normaliseBlocks(blocks, EASEL_BLOCK_SCHEMA);
  await replaceDocument(pageId, normalised, user.id);
  await syncPageFileRefs(pageId, { blocks: normalised }, user);
}

/**
 * The first document of a page created moments ago that no editor has opened yet: written to
 * D1 directly, as the importer does, instead of waking the page's Durable Object. The DO seeds
 * itself from this snapshot the first time the page is opened.
 */
export async function seedDocument(user: SessionUser, pageId: string, blocks: unknown[]) {
  const normalised = normaliseBlocks(blocks, EASEL_BLOCK_SCHEMA);
  await db()
    .update(pageDocuments)
    .set({
      snapshotJson: normalised,
      plainText: blocksToPlainText(normalised),
      updatedAt: nowIso(),
    })
    .where(eq(pageDocuments.pageId, pageId));
  // What an untitled page is listed by, as the page's Durable Object would keep it.
  await db()
    .update(pages)
    .set({ firstLine: firstLineOf(normalised) })
    .where(eq(pages.id, pageId));
  await syncPageFileRefs(pageId, { blocks: normalised }, user);
  await enqueue({ type: "index_page", pageId });
}

export async function applyBuiltInTemplate(
  user: SessionUser,
  pageId: string,
  templateId: string,
): Promise<AppliedTemplate> {
  const template: BuiltInTemplate | undefined = builtInTemplate(templateId);
  if (!template) throw notFound("Template not found");
  return applyTemplate(user, await requireEmptyTarget(user, pageId), template);
}

/** Fills an empty page from a template: its databases, sub-pages, document and look. */
export async function applyTemplate(
  user: SessionUser,
  page: Target,
  template: BuiltInTemplate,
  write: DocumentWriter = writeDocument,
): Promise<AppliedTemplate> {
  const pageId = page.id;
  if (!page.workspaceId) throw badRequest("The page does not belong to a workspace");

  const built = new Map<string, { databaseId: string; viewId: string }>();
  for (const spec of template.databases ?? [])
    built.set(spec.key, await buildDatabase(spec, pageId, page.workspaceId, user.id));
  const pageIds = await buildSubPages(user, template.pages ?? [], pageId, page.workspaceId, write);

  await write(user, pageId, resolveRefs(template.blocks, built, pageIds));
  const settings = template.settings ?? {};
  await updatePage(
    pageId,
    {
      ...(page.title.trim() ? {} : { title: template.title }),
      ...(page.iconJson ? {} : { icon: { type: "emoji", emoji: template.emoji } }),
      ...(settings.fullWidth ? { fullWidth: true } : {}),
      ...(settings.style ? { style: settings.style } : {}),
      ...(settings.cover && !page.coverJson
        ? { cover: { type: "gradient", id: settings.cover } }
        : {}),
    },
    user.id,
  );
  return { pageId, databaseIds: [...built.values()].map((b) => b.databaseId) };
}

async function copyOwnedChildren(
  blocks: any[],
  source: Target,
  targetId: string,
  user: SessionUser,
  databaseIds: string[],
): Promise<any[]> {
  const out: any[] = [];
  for (const block of blocks) {
    const next = { ...block, props: { ...(block.props ?? {}) } };
    const ownedId =
      block.type === "childDatabase"
        ? block.props?.databaseId
        : block.type === "childPage"
          ? block.props?.pageId
          : null;
    if (typeof ownedId === "string" && ownedId) {
      const child = await requirePage(ownedId).catch(() => null);
      if (child && child.parentId === source.id && child.workspaceId === source.workspaceId) {
        await requirePermission(user, child.id, "view");
        const copy = await duplicatePage(child.id, user.id, {
          parentType: "page",
          parentId: targetId,
          titleSuffix: "",
        });
        if (block.type === "childDatabase") {
          next.props.databaseId = copy.id;
          const [view] = await loadViews(copy.id);
          next.props.viewId = view?.id ?? "";
          databaseIds.push(copy.id);
        } else next.props.pageId = copy.id;
      }
    }
    if (Array.isArray(block.children))
      next.children = await copyOwnedChildren(block.children, source, targetId, user, databaseIds);
    out.push(next);
  }
  return out;
}

export async function applyWorkspaceTemplate(
  user: SessionUser,
  pageId: string,
  sourceId: string,
): Promise<AppliedTemplate> {
  const page = await requireEmptyTarget(user, pageId);
  const source = await requirePage(sourceId);
  if (source.workspaceId !== page.workspaceId || source.archived)
    throw notFound("Template not found");
  await requirePermission(user, sourceId, "view");
  if (source.kind !== "page" || !(await isPageTemplate(sourceId)))
    throw badRequest("That page is not a template");
  const access = await activeRoleIn(user, page.workspaceId);
  if (!access || access.role === "guest") throw forbidden("Guests cannot use workspace templates");

  const databaseIds: string[] = [];
  const blocks = await copyOwnedChildren(
    await pageSnapshot(sourceId),
    source,
    pageId,
    user,
    databaseIds,
  );
  await writeDocument(user, pageId, blocks);
  await updatePage(
    pageId,
    {
      ...(page.title.trim() ? {} : { title: source.title }),
      ...(page.iconJson || !source.iconJson ? {} : { icon: source.iconJson }),
      ...(page.coverJson || !source.coverJson ? {} : { cover: source.coverJson }),
    },
    user.id,
  );
  return { pageId, databaseIds };
}

export async function convertToDatabase(
  user: SessionUser,
  pageId: string,
  layout: TemplateLayout,
): Promise<{ databaseId: string; viewId: string }> {
  const page = await requireEmptyTarget(user, pageId);
  if (page.databaseId) throw badRequest("A row cannot become a database");
  if (page.parentType === "database") throw badRequest("A row cannot become a database");
  if (page.parentType === "agent") throw badRequest("An agent’s page can’t become a database");
  const created = await createDatabase({
    pageId,
    parentType: page.parentType,
    parentId: page.parentId,
    title: page.title,
    actorId: user.id,
    workspaceId: page.workspaceId,
    layout,
  });
  return created;
}
