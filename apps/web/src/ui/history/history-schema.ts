import { easelSchemaWithColumns } from "@/editor/schema";
import { BlockNoteSchema, createStyleSpec } from "@blocknote/core";
import { DIFF_STYLE } from "./diff";

const diffStyle = createStyleSpec(
  { type: DIFF_STYLE, propSchema: "string" },
  {
    render: (value) => {
      const removed = value === "del";
      const dom = document.createElement(removed ? "del" : "ins");
      dom.className = removed ? "easel-diff-del" : "easel-diff-ins";
      return { dom, contentDOM: dom };
    },
  },
);

/**
 * The page schema plus one display-only style for highlighted changes. It is built from the
 * page schema's own specs (never `extend`, which mutates the shared schema), so every block
 * renders exactly as it does on the page.
 */
export const historySchema = BlockNoteSchema.create({
  blockSpecs: easelSchemaWithColumns.blockSpecs as any,
  inlineContentSpecs: easelSchemaWithColumns.inlineContentSpecs as any,
  styleSpecs: { ...easelSchemaWithColumns.styleSpecs, [DIFF_STYLE]: diffStyle } as any,
});
