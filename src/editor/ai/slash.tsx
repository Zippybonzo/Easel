import { AiMark } from "@/ui/ai";
import { ImagePlus, ListChecks, PenLine, ScrollText } from "@/ui/icons";
import type { ReactNode } from "react";
import { markFreshBlock } from "../blocks/editor-context";
import { caretTarget } from "./context";
import { type RunSpec, aiController } from "./controller";

/** The slash menu's "AI" group. Each entry appears only when its feature is on. */

export type AiSlashFeatures = {
  writing: boolean;
  blocks: boolean;
  images: boolean;
  customAgents: boolean;
};

type Item = {
  key: string;
  title: string;
  group: string;
  subtext: string;
  aliases: string[];
  icon: ReactNode;
  onItemClick: () => void;
};

const GROUP = "AI";

function insertAtCaret(editor: any, block: Record<string, unknown>) {
  const current = editor.getTextCursorPosition().block;
  const empty =
    current.type === "paragraph" && Array.isArray(current.content) && !current.content.length;
  const inserted = empty
    ? editor.replaceBlocks([current], [block]).insertedBlocks?.[0]
    : editor.insertBlocks([block], current, "after")[0];
  if (!inserted) return;
  const next = editor.getNextBlock?.(inserted);
  if (!next) editor.insertBlocks([{ type: "paragraph" }], inserted, "after");
}

export function aiSlashItems(editor: any, features: AiSlashFeatures): Item[] {
  const items: Item[] = [];
  const write = (run?: RunSpec) => () => {
    const target = caretTarget(editor);
    if (target) aiController(editor).open({ mode: "write", target, run });
  };
  const mark = <AiMark size={16} tone="current" />;
  if (features.writing) {
    items.push(
      {
        key: "ai-ask",
        title: "Ask AI",
        group: GROUP,
        subtext: "Write, draft or brainstorm with AI.",
        aliases: ["ai", "write", "draft", "generate", "assistant"],
        icon: mark,
        onItemClick: write(),
      },
      {
        key: "ai-continue",
        title: "Continue writing",
        group: GROUP,
        subtext: "Let AI write the next few lines.",
        aliases: ["ai", "continue", "keep writing", "more"],
        icon: <PenLine size={16} />,
        onItemClick: write({ action: "continue" }),
      },
      {
        key: "ai-summary",
        title: "Summarise page",
        group: GROUP,
        subtext: "Add a short summary of this page.",
        aliases: ["ai", "summary", "summarize", "tldr", "recap"],
        icon: <ScrollText size={16} />,
        onItemClick: write({ action: "summarize_page" }),
      },
      {
        key: "ai-actions",
        title: "Action items",
        group: GROUP,
        subtext: "Pull the to-dos out of this page.",
        aliases: ["ai", "todo", "tasks", "next steps", "action items"],
        icon: <ListChecks size={16} />,
        onItemClick: write({ action: "action_items_page" }),
      },
    );
  }
  if (features.blocks)
    items.push({
      key: "ai-block",
      title: "AI block",
      group: GROUP,
      subtext: "A prompt that writes from this page, refreshed when you ask.",
      aliases: ["ai", "ai block", "prompt", "live", "refresh", "generated"],
      icon: mark,
      onItemClick: () => {
        const id = crypto.randomUUID();
        markFreshBlock(id);
        insertAtCaret(editor, { id, type: "aiBlock", props: {} });
      },
    });
  if (features.images)
    items.push({
      key: "ai-image",
      title: "AI image",
      group: GROUP,
      subtext:
        "A picture from a description. Pick the model and shape, and make it again any time.",
      aliases: [
        "ai",
        "image",
        "picture",
        "generate image",
        "image generation",
        "illustration",
        "dall-e",
        "flux",
      ],
      icon: <ImagePlus size={16} />,
      onItemClick: () => {
        const id = crypto.randomUUID();
        markFreshBlock(id);
        insertAtCaret(editor, { id, type: "aiImage", props: {} });
      },
    });
  if (features.customAgents)
    items.push({
      key: "ai-agent",
      title: "Embedded agent",
      group: GROUP,
      subtext: "Put a custom agent on this page for anyone to use.",
      aliases: ["ai", "agent", "custom agent", "bot", "assistant"],
      icon: mark,
      onItemClick: () => insertAtCaret(editor, { type: "agentEmbed", props: { agentId: "" } }),
    });
  return items;
}
