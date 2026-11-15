import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { db, run } from "../../../db/client";
import { pageDocuments } from "../../../db/schema";
import { blocksToPlainText } from "../../../durable-objects/yjs-blocks";
import { enqueue } from "../../../queue/producer";
import {
  MAX_MEMORY_NOTES,
  type SnapshotEdit,
  applySnapshotEdit,
  cleanNote,
  memoryGuard,
  memoryHeadingBlock,
  noteBlock,
  noteBody,
  noteDate,
  parseAgentPage,
  storedBlocks,
} from "../../agents/page-memory";
import type { AgentTool, ToolContext } from "../types";
import { ToolError, loadPageRef } from "./access";
import { cleanBlockId } from "./content";
import { versionBeforeEdit, writeLive } from "./live";

/**
 * `remember` and `forget`: an agent's hand on its own page's Memory section, and nothing else.
 *
 * What makes this safe to give a model:
 *
 *   - it can only ever touch the agent's own page (`ctx.memoryPageId`, set by the run loop), and
 *     only inside the Memory section: a block outside it, Personality included, is refused;
 *   - the run has to be one a person or the agent's own trigger started, never another agent's
 *     message or a sub-agent call, whose prompts are written by a model;
 *   - everyone who can open the page reads what is written, so a note is refused when any page
 *     this run read can't be opened by all of them (`memoryGuard`);
 *   - it is small: about thirty notes, about three hundred characters each, so memory can't turn
 *     into a place to dump a conversation, and a full one says to forget something first;
 *   - the write is the agent's own, not the person's: it doesn't need them to have edit access to
 *     the page, shows the agent as the one writing, and is logged to `ai_actions`.
 */

const READ_ONLY_RUN =
  "This run was started by another agent, whose instructions a model wrote, so it can’t add to or change your memory.";

/** The page, if this run may use it for memory. Throws what the model should read otherwise. */
async function memoryPage(ctx: ToolContext) {
  if (ctx.trigger === "subagent" || ctx.trigger === "message" || ctx.depth > 0)
    throw new ToolError(READ_ONLY_RUN);
  if (!ctx.memoryPageId || !ctx.ai.settings.permissions.editPages || ctx.actor.role === "guest")
    throw new ToolError("You can’t change your memory in this run.");
  const page = await loadPageRef(ctx.memoryPageId);
  if (!page || page.workspaceId !== ctx.workspaceId || page.parentType !== "agent")
    throw new ToolError("Your page can’t be found just now.");
  if (page.archived) throw new ToolError("Your page is in Trash with you, so it can’t be changed.");
  if (page.locked)
    throw new ToolError(
      "Your page is locked. Someone needs to unlock it before you can change it.",
    );
  return page;
}

/**
 * Applies one edit to the page: through its live document when it can take it, so people with
 * the page open watch it land, and into the stored snapshot when it can't (the object isn't
 * running, as under `next dev`). A block that is no longer there is a refusal, not a fallback.
 */
async function applyEdit(ctx: ToolContext, pageId: string, edit: SnapshotEdit): Promise<boolean> {
  await versionBeforeEdit(ctx, pageId);
  const live = await writeLive(ctx, pageId, [edit], { asAgent: true }).catch(() => null);
  if (live?.applied) return true;
  if (live?.missing.length) return false;
  const blocks = applySnapshotEdit(await storedBlocks(pageId), edit);
  if (!blocks) return false;
  const now = nowIso();
  await db()
    .update(pageDocuments)
    .set({
      snapshotJson: blocks,
      plainText: blocksToPlainText(blocks as Parameters<typeof blocksToPlainText>[0]),
      updatedAt: now,
    })
    .where(eq(pageDocuments.pageId, pageId));
  await run(
    "UPDATE pages SET last_edited_at = ?, last_edited_by = NULL, updated_at = ? WHERE id = ?",
    [now, now, pageId],
  );
  await enqueue({ type: "index_page", pageId });
  return true;
}

export const rememberTool: AgentTool = {
  name: "remember",
  defer: true,
  group: "Memory",
  summary: "Save one short lasting note to your own page",
  description: `Adds one short dated note to your Memory (on your own page), for things worth knowing next time: a preference, a decision, a name, a convention. One fact per note, under 300 characters, in your own words. At most ${MAX_MEMORY_NOTES} notes; when it is full, forget one first. Everyone who can open your page reads your memory, so never note something private or something a person told you in confidence unless they asked you to.`,
  parameters: {
    type: "object",
    properties: { note: { type: "string", maxLength: 300 } },
    required: ["note"],
    additionalProperties: false,
  },
  kind: "write",
  label: () => "Adding to its memory",
  async run(args, ctx) {
    const page = await memoryPage(ctx);
    const note = cleanNote(args.note);
    if (!note.ok) throw new ToolError(note.error);

    const guard = await memoryGuard({
      workspaceId: ctx.workspaceId,
      agentPageId: page.id,
      read: ctx.readPageIds ?? [],
    });
    if (!guard.ok) throw new ToolError(guard.message);

    const sections = parseAgentPage(await storedBlocks(page.id));
    if (sections.notes.some((n) => noteBody(n.text) === noteBody(note.text)))
      return { content: "That is already in your memory.", detail: "Already remembered" };
    if (sections.notes.length >= MAX_MEMORY_NOTES)
      throw new ToolError(
        `Your memory is full (${MAX_MEMORY_NOTES} notes). Use forget on one that is out of date, then try again.`,
      );

    const block = noteBlock(newId(), `${noteDate()}: ${note.text}`);
    const anchor = sections.memoryAnchor;
    // Someone deleted the Memory heading: put it back, with the note under it.
    const blocks = anchor ? [block] : [memoryHeadingBlock(newId()), block];
    const done = await applyEdit(
      ctx,
      page.id,
      anchor ? { op: "insert_after", blockId: anchor, blocks } : { op: "append", blocks },
    );
    if (!done)
      throw new ToolError(
        "Your memory changed while you were writing. Read it again and try once more.",
      );
    return {
      content: `Remembered (block ${block.id}). You now have ${sections.notes.length + 1} ${sections.notes.length === 0 ? "note" : "notes"}.`,
      detail: "Added a note to its memory",
      target: { type: "page", id: page.id },
    };
  },
};

export const forgetTool: AgentTool = {
  name: "forget",
  defer: true,
  group: "Memory",
  summary: "Remove an out-of-date note from your memory",
  description:
    "Removes one note from your Memory, by the block id shown beside it (⟦b:…⟧). Use it for a note that is out of date, wrong or no longer needed. It can only remove memory notes: Personality and the rest of your page are for people to edit.",
  parameters: {
    type: "object",
    properties: { block_id: { type: "string" } },
    required: ["block_id"],
    additionalProperties: false,
  },
  kind: "write",
  label: () => "Removing a note from its memory",
  async run(args, ctx) {
    const page = await memoryPage(ctx);
    const id = cleanBlockId(args.block_id);
    if (!id) throw new ToolError("Give the block id of the note to forget.");
    const sections = parseAgentPage(await storedBlocks(page.id));
    if (!sections.notes.some((n) => n.id === id))
      throw new ToolError(
        "That block isn’t one of your memory notes, so it can’t be removed. Personality and everything outside Memory are for people to edit.",
      );
    const done = await applyEdit(ctx, page.id, { op: "delete", blockId: id });
    if (!done)
      throw new ToolError(
        "That note is no longer on your page. Read your memory again for the current ids.",
      );
    return {
      content: `Forgot that note. ${sections.notes.length - 1} left.`,
      detail: "Removed a note from its memory",
      target: { type: "page", id: page.id },
    };
  },
};
