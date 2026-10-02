import { easelSchemaWithColumns } from "@/editor/schema";
import { type SchemaSource, describeSchema } from "@/lib/block-schema";
import { DIFF_STYLE } from "@/ui/history/diff";
import { historySchema } from "@/ui/history/history-schema";
import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";

describe("history schema", () => {
  it("renders every page block and adds only the diff style", () => {
    expect(Object.keys(historySchema.blockSchema).sort()).toEqual(
      Object.keys(easelSchemaWithColumns.blockSchema).sort(),
    );
    expect(Object.keys(historySchema.styleSchema).sort()).toEqual(
      [...Object.keys(easelSchemaWithColumns.styleSchema), DIFF_STYLE].sort(),
    );
    expect(easelSchemaWithColumns.styleSchema).not.toHaveProperty(DIFF_STYLE);
    const page = describeSchema(easelSchemaWithColumns as unknown as SchemaSource);
    const history = describeSchema(historySchema as unknown as SchemaSource);
    expect(history.blocks).toEqual(page.blocks);
    expect(history.inline).toEqual(page.inline);
  });

  it("keeps diff runs through the editor document", () => {
    const editor = BlockNoteEditor.create({
      schema: historySchema,
      initialContent: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "kept ", styles: {} },
            { type: "text", text: "added", styles: { [DIFF_STYLE]: "ins", bold: true } },
          ],
        },
        { type: "callout", props: { icon: "💡" }, content: "Callout" },
      ] as any,
    });
    const [paragraph, callout] = editor.document as any[];
    expect(paragraph.content[1].styles).toEqual({ [DIFF_STYLE]: "ins", bold: true });
    expect(callout.type).toBe("callout");
  });
});
