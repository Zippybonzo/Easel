import { bugTracker } from "./bug-tracker";
import { designSpec } from "./design-spec";
import { docsHome } from "./docs-home";
import { meetingNotes } from "./meeting-notes";
import { oneOnOne } from "./one-on-one";
import { projectTracker } from "./project-tracker";
import { readingList } from "./reading-list";
import { retrospective } from "./retrospective";
import { roadmap } from "./roadmap";
import { studentHub } from "./student-hub";
import { teamHome } from "./team-home";
import { DATABASE_REF_PREFIX, PAGE_REF_PREFIX } from "./types";
import type { BuiltInTemplate, TemplateBlock } from "./types";
import { weeklyPlan } from "./weekly-plan";

export * from "./types";

export const BUILT_IN_TEMPLATES: BuiltInTemplate[] = [
  meetingNotes,
  weeklyPlan,
  projectTracker,
  readingList,
  bugTracker,
  designSpec,
  oneOnOne,
  retrospective,
  roadmap,
  docsHome,
  studentHub,
  teamHome,
];

export const builtInTemplate = (id: string): BuiltInTemplate | undefined =>
  BUILT_IN_TEMPLATES.find((t) => t.id === id);

export function previewBlocks(template: BuiltInTemplate): TemplateBlock[] {
  const swap = (block: TemplateBlock): TemplateBlock => {
    if (block.type === "childDatabase") {
      const key = String(block.props?.databaseId ?? "").slice(DATABASE_REF_PREFIX.length);
      const db = template.databases?.find((d) => d.key === key);
      const names = db?.properties.map((prop) => prop.name).join(", ");
      const text = `${db?.title ?? "Database"} (${db?.layout ?? "table"} view). Properties: Name${names ? `, ${names}` : ""}`;
      return {
        type: "callout",
        props: { icon: "🗂️", color: "gray" },
        content: [{ type: "text", text, styles: {} }],
      };
    }
    if (block.type === "childPage") {
      const ref = String(block.props?.pageId ?? "");
      const page = ref.startsWith(PAGE_REF_PREFIX)
        ? template.pages?.find((pg) => pg.key === ref.slice(PAGE_REF_PREFIX.length))
        : undefined;
      const db = ref.startsWith(DATABASE_REF_PREFIX)
        ? template.databases?.find((d) => d.key === ref.slice(DATABASE_REF_PREFIX.length))
        : undefined;
      const label = page
        ? `${page.emoji ? `${page.emoji} ` : ""}${page.title}`
        : `🗂️ ${db?.title ?? "Page"}`;
      return {
        type: "paragraph",
        content: [{ type: "text", text: label, styles: { underline: true } }],
      };
    }
    return block.children ? { ...block, children: block.children.map(swap) } : block;
  };
  return template.blocks.map(swap);
}
