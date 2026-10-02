import { EaselThreadStore } from "@/editor/comments-store";
import { easelSchemaWithColumns, multiColumnDropCursor } from "@/editor/schema";
import { EASEL_BLOCK_SCHEMA, normaliseBlocks } from "@/lib/block-schema";
import { zPageStyle } from "@/lib/page-style";
import { blocksToYDoc, yDocToBlocks } from "@/server/durable-objects/yjs-blocks";
import {
  BUILT_IN_TEMPLATES,
  type BuiltInTemplate,
  DATABASE_REF_PREFIX,
  PAGE_REF_PREFIX,
  type TemplateBlock,
  builtInTemplate,
  previewBlocks,
} from "@/templates";
import { GRADIENTS } from "@/ui/gradients";
import { BlockNoteEditor } from "@blocknote/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";

beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 500 })),
  );
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const pmSchema = (() => {
  const doc = new Y.Doc();
  return (
    BlockNoteEditor.create({
      schema: easelSchemaWithColumns as any,
      dropCursor: multiColumnDropCursor as any,
      collaboration: {
        provider: { doc, awareness: new Awareness(doc) } as any,
        fragment: doc.getXmlFragment("document"),
        user: { name: "Tester", color: "#ff0000" },
      },
      comments: { threadStore: new EaselThreadStore("page1", "user1") as any },
      resolveUsers: async () => [],
    } as any) as any
  ).pmSchema;
})();

const walk = (blocks: TemplateBlock[], out: TemplateBlock[] = []) => {
  for (const block of blocks) {
    out.push(block);
    walk(block.children ?? [], out);
  }
  return out;
};

const fakeId = (n: number) => `01M3XZ82SN${String(n).padStart(16, "0")}`;

/** What applyBuiltInTemplate does with the refs once the databases and pages exist. */
function resolve(template: BuiltInTemplate): TemplateBlock[] {
  const ids = new Map<string, string>();
  let n = 0;
  const idFor = (ref: string) => {
    if (!ids.has(ref)) ids.set(ref, fakeId(++n));
    return ids.get(ref)!;
  };
  const visit = (blocks: TemplateBlock[]): TemplateBlock[] =>
    blocks.map((block) => {
      const props = { ...(block.props ?? {}) };
      for (const key of ["databaseId", "pageId"])
        if (typeof props[key] === "string" && String(props[key]).startsWith("$"))
          props[key] = idFor(String(props[key]));
      if (block.type === "childDatabase") props.viewId = fakeId(900);
      return { ...block, props, ...(block.children ? { children: visit(block.children) } : {}) };
    });
  return visit(template.blocks);
}

const dashboards = ["student-hub", "team-home"].map((id) => builtInTemplate(id)!);

describe("dashboard page templates", () => {
  it("are registered", () => {
    expect(dashboards.every(Boolean)).toBe(true);
    expect(BUILT_IN_TEMPLATES.filter((t) => t.id === "student-hub")).toHaveLength(1);
  });

  it.each(dashboards.map((t) => [t.id, t] as const))(
    "%s survives block-schema validation without losing a block",
    (_id, template) => {
      for (const blocks of [
        template.blocks,
        ...(template.pages ?? []).map((pg) => pg.blocks ?? []),
      ]) {
        const normalised = normaliseBlocks(blocks, EASEL_BLOCK_SCHEMA);
        expect(walk(normalised as TemplateBlock[]).map((b) => b.type)).toEqual(
          walk(blocks).map((b) => b.type),
        );
      }
    },
  );

  it.each(dashboards.map((t) => [t.id, t] as const))(
    "%s converts to a Y.Doc the editor accepts and back without loss",
    (_id, template) => {
      const normalised = normaliseBlocks(resolve(template), EASEL_BLOCK_SCHEMA);
      const doc = blocksToYDoc(normalised);
      expect(() =>
        yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment("document"), pmSchema).check(),
      ).not.toThrow();
      expect(yDocToBlocks(doc)).toEqual(normalised);
    },
  );

  it.each(dashboards.map((t) => [t.id, t] as const))(
    "%s links only pages and databases it declares, and declares none it never uses",
    (_id, template) => {
      const pageKeys = new Set((template.pages ?? []).map((pg) => pg.key));
      const dbKeys = new Set((template.databases ?? []).map((d) => d.key));
      const usedPages = new Set<string>();
      for (const block of walk(template.blocks)) {
        const ref = String(block.props?.pageId ?? block.props?.databaseId ?? "");
        if (ref.startsWith(PAGE_REF_PREFIX)) usedPages.add(ref.slice(PAGE_REF_PREFIX.length));
        if (ref.startsWith(DATABASE_REF_PREFIX))
          expect(dbKeys.has(ref.slice(DATABASE_REF_PREFIX.length))).toBe(true);
      }
      expect([...usedPages].sort()).toEqual([...pageKeys].sort());
    },
  );

  it.each(dashboards.map((t) => [t.id, t] as const))(
    "%s seeds rows that match its own properties",
    (_id, template) => {
      const gradients = new Set(GRADIENTS.map((g) => g.id));
      for (const db of template.databases ?? []) {
        const byName = new Map(db.properties.map((p) => [p.name, p]));
        for (const row of db.rows ?? []) {
          if (row.cover) expect(gradients.has(row.cover)).toBe(true);
          for (const [name, value] of Object.entries(row.values ?? {})) {
            const prop = byName.get(name);
            expect(prop, `${db.key}.${name}`).toBeTruthy();
            if (prop?.options) expect(prop.options.map((o) => o.name)).toContain(value);
          }
        }
        if (db.layout === "board")
          expect(db.properties.some((p) => p.type === "select" || p.type === "status")).toBe(true);
      }
      if (template.settings?.cover) expect(gradients.has(template.settings.cover)).toBe(true);
      if (template.settings?.style)
        expect(zPageStyle.safeParse(template.settings.style).success).toBe(true);
    },
  );

  it("builds the student hub like the reference dashboard", () => {
    const hub = builtInTemplate("student-hub")!;
    expect(hub.settings?.fullWidth).toBe(true);
    const [banner, top, bottom] = hub.blocks;
    expect(banner).toMatchObject({ type: "heading", props: { backgroundColor: "brown" } });
    expect(top?.type).toBe("columnList");
    expect(top?.children).toHaveLength(3);
    expect(bottom?.children).toHaveLength(2);
    const [left, middle, right] = top!.children!;
    expect(left!.children!.map((b) => b.type)).toEqual(["image", "callout", "callout"]);
    expect(left!.children![1]!.children!.every((b) => b.type === "childPage")).toBe(true);
    expect(middle!.children!.map((b) => b.type)).toEqual(["heading", "childDatabase"]);
    expect(right!.children!.map((b) => b.type)).toEqual(["embed", "callout", "embed"]);
    expect(right!.children![2]!.props?.provider).toBe("spotify");
    const layouts = Object.fromEntries((hub.databases ?? []).map((d) => [d.key, d.layout]));
    expect(layouts).toEqual({ classes: "gallery", timetable: "board", assignments: "list" });
    const days = hub.databases!.find((d) => d.key === "timetable")!.properties[0]!.options!;
    expect(days.map((o) => o.name)).toEqual([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
    ]);
  });

  it("previews page links as text instead of broken links", () => {
    for (const template of dashboards) {
      const preview = walk(previewBlocks(template));
      expect(preview.some((b) => b.type === "childPage" || b.type === "childDatabase")).toBe(false);
      expect(normaliseBlocks(previewBlocks(template), EASEL_BLOCK_SCHEMA)).toHaveLength(
        template.blocks.length,
      );
    }
  });
});
