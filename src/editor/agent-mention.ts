"use client";

import { browserTimeZone } from "@/ai/client";
import { ApiError, apiPost } from "@/lib/fetcher";
import { createBlockNoteExtension } from "@blocknote/core";

/**
 * An agent @-mentioned in a page, and sent.
 *
 * A run only ever starts from something the person does in their own browser: Enter at the end
 * of a block they just wrote an agent mention in, or "Send" on the chip. Nothing in a page
 * starts one. That includes a chip that arrives from somewhere else (another person's edit, or
 * an agent writing into the page): Enter only sends a chip this session inserted, and a chip
 * that merely sits in a block is a plain mention until someone sends it.
 *
 * The instruction is the text after the chip, in the same block: "@Writer tighten the intro
 * below". Once sent, the conversation's id is stored on the chip (`threadId`), so collaborators
 * can see it was sent and the sender can open it.
 */

export const AGENT_TOAST_EVENT = "easel:agent-mention-toast";

/** The editor shows these as a toast (a hint, or a failure to send). */
export function agentMentionToast(message: string, tone: "info" | "error" = "info") {
  window.dispatchEvent(new CustomEvent(AGENT_TOAST_EVENT, { detail: { message, tone } }));
}

/** Blocks where this session inserted an agent mention that has not been sent yet. */
const inserted = new Set<string>();

/** Called when the person picks an agent from the @ menu, with the block it landed in. */
export function noteAgentMentionInserted(blockId: string | undefined, agentName: string) {
  if (blockId) inserted.add(blockId);
  agentMentionToast(`Type what ${agentName} should do, then press Enter`);
}

type Inline = { type: string; props?: Record<string, any>; text?: string; content?: unknown };

const isUnsentAgent = (node: Inline) =>
  node.type === "mention" && node.props?.kind === "agent" && !node.props?.threadId;

/** The text after the chip at `index`: what the agent is asked to do. */
export function instructionAfter(content: Inline[], index: number): string {
  const text = (node: Inline): string => {
    if (node.type === "text") return node.text ?? "";
    if (node.type === "link")
      return ((node.content as Inline[]) ?? []).map((c) => text(c)).join("");
    if (node.type === "mention") return node.props?.label ? `@${node.props.label}` : "";
    return "";
  };
  return content
    .slice(index + 1)
    .map(text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Sends the first unsent agent mention in the block. Resolves true when something was sent (or
 * was refused with a message shown), false when the block holds nothing to send.
 */
export async function sendAgentMention(
  editor: any,
  pageId: string,
  blockId: string,
  options: { agentId?: string } = {},
): Promise<boolean> {
  const block = editor.getBlock(blockId);
  const content = (Array.isArray(block?.content) ? block.content : []) as Inline[];
  const index = content.findIndex(
    (n) => isUnsentAgent(n) && (!options.agentId || n.props?.id === options.agentId),
  );
  if (index === -1) return false;
  const chip = content[index]!;
  const name = String(chip.props?.label || "the agent");
  const instruction = instructionAfter(content, index);
  if (!instruction) {
    agentMentionToast(`Type what ${name} should do, then press Enter`);
    return true;
  }
  inserted.delete(blockId);
  try {
    const { threadId } = await apiPost<{ threadId: string }>("/api/ai/page-mentions", {
      pageId,
      blockId,
      agentId: String(chip.props?.id),
      instruction,
      timeZone: browserTimeZone() ?? undefined,
    });
    // Marks the chip as sent (the block may have changed meanwhile, so look it up again).
    const fresh = editor.getBlock(blockId);
    const next = (Array.isArray(fresh?.content) ? fresh.content : []) as Inline[];
    const at = next.findIndex((n) => isUnsentAgent(n) && n.props?.id === chip.props?.id);
    if (fresh && at !== -1)
      editor.updateBlock(fresh, {
        content: next.map((n, i) => (i === at ? { ...n, props: { ...n.props, threadId } } : n)),
      });
    return true;
  } catch (error) {
    // Still unsent: Enter or the chip can try again.
    inserted.add(blockId);
    agentMentionToast(
      error instanceof ApiError || error instanceof Error
        ? error.message
        : "Couldn’t send that. Try again.",
      "error",
    );
    return true;
  }
}

/** True when the caret is at the very end of its text block. */
function atBlockEnd(editor: any): boolean {
  try {
    const { $to, empty } = editor.prosemirrorState.selection;
    return empty && $to.parentOffset === $to.parent.content.size;
  } catch {
    return false;
  }
}

/**
 * Enter at the end of a block holding an agent mention this session inserted sends it instead
 * of splitting the block. Shift+Enter still breaks the line. Runs ahead of BlockNote's own Enter.
 */
export function agentMentionExtension(getPageId: () => string | null) {
  const extension = createBlockNoteExtension({
    key: "easel-agent-mention",
    keyboardShortcuts: {
      Enter: ({ editor }: { editor: any }) => {
        const pageId = getPageId();
        if (!pageId || !editor.isEditable) return false;
        let block: any;
        try {
          block = editor.getTextCursorPosition().block;
        } catch {
          return false;
        }
        if (!block || !inserted.has(block.id) || !atBlockEnd(editor)) return false;
        const content = Array.isArray(block.content) ? (block.content as Inline[]) : [];
        const at = content.findIndex(isUnsentAgent);
        if (at === -1) {
          inserted.delete(block.id);
          return false;
        }
        // Nothing typed after the chip yet: say what is expected, and keep the block as it is.
        if (!instructionAfter(content, at)) {
          agentMentionToast(
            `Type what ${String(content[at]?.props?.label || "the agent")} should do, then press Enter`,
          );
          return true;
        }
        // Sending leaves the caret where Enter would have: in a fresh block below.
        const [below] = editor.insertBlocks([{ type: "paragraph" }], block, "after");
        if (below) editor.setTextCursorPosition(below, "start");
        void sendAgentMention(editor, pageId, block.id);
        return true;
      },
    },
  });
  Object.defineProperty(extension, "priority", { value: 1000 });
  return extension;
}
