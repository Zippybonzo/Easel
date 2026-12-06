"use client";

import { useAi } from "@/ai/context";
import { formatCombo } from "@/lib/keyboard";
import { AiMark } from "@/ui/ai";
import { useBlockNoteEditor, useComponentsContext, useSelectedBlocks } from "@blocknote/react";
import { selectionTarget } from "./context";
import { aiController } from "./controller";
import { fileIdOf } from "./image-panel";

/**
 * The formatting toolbar's AI entries: "Ask AI" first, for selected text, and "Edit with AI"
 * on a selected image when a model that can see and draw is offered.
 */

export function AskAiButton() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const ai = useAi();
  const blocks = useSelectedBlocks(editor) as any[];
  if (!ai.can("writing") || !editor.isEditable || !aiController(editor).ready) return null;
  // Text only: an image or a table range has nothing to rewrite.
  const textual = blocks.every(
    (b) => editor.schema.blockSchema[b.type]?.content === "inline" && b.type !== "codeBlock",
  );
  if (!blocks.length || !textual) return null;
  return (
    <Components.FormattingToolbar.Button
      className="bn-button easel-ask-ai"
      data-test="ask-ai"
      label="Ask AI"
      mainTooltip="Ask AI"
      secondaryTooltip={formatCombo("Mod+J")}
      icon={<AiMark size={16} />}
      onClick={() => {
        const target = selectionTarget(editor);
        if (target) aiController(editor).open({ mode: "write", target });
      }}
    >
      Ask AI
    </Components.FormattingToolbar.Button>
  );
}

export function EditImageButton() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const ai = useAi();
  const blocks = useSelectedBlocks(editor) as any[];
  const block = blocks.length === 1 ? blocks[0] : null;
  if (!block || block.type !== "image" || !fileIdOf(block.props?.url)) return null;
  if (!ai.can("images") || !editor.isEditable || !aiController(editor).ready) return null;
  if (!ai.models.image.some((m) => m.vision && m.imageOut)) return null;
  return (
    <Components.FormattingToolbar.Button
      className="bn-button easel-ask-ai"
      data-test="edit-image-ai"
      label="Edit with AI"
      mainTooltip="Edit with AI"
      icon={<AiMark size={16} />}
      onClick={() => aiController(editor).open({ mode: "image-edit", blockId: block.id })}
    >
      Edit with AI
    </Components.FormattingToolbar.Button>
  );
}
