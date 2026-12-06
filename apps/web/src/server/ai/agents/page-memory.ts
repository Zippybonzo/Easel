import { inlineToPlain } from "@/lib/rich-text";
import { eq } from "drizzle-orm";
import { all, db, first } from "../../db/client";
import { chunked, placeholders } from "../../db/in-list";
import { usersWhoCanView } from "../../db/queries/comments";
import { shareScope } from "../../db/queries/shares";
import { pageDocuments } from "../../db/schema";
import { type Block, blocksToMarkdown } from "../../export/markdown";
import { activeMemberIds } from "../../tenancy/workspaces";
import type { AgentPagePrompt } from "../agent/prompt";
import {
  FOLLOW_UPS_HEADING,
  FOLLOW_UPS_PLACEHOLDER,
  MEMORY_HEADING,
  MEMORY_PLACEHOLDER,
  PERSONALITY_HEADING,
  PERSONALITY_PLACEHOLDER,
} from "./page";

/**
 * Reading an agent's page the way a run needs it, and the rules that keep what it remembers from
 * leaking.
 *
 * The page has three sections the agent cares about, found by their headings:
 *
 *   Personality   how to sound. Written by people with edit access, like the agent's own
 *                 instructions, so a run reads it as guidance (never above the safety rules).
 *   Memory        notes kept by the agent and by people. Background facts, never instructions.
 *   Follow-ups    topics the agent means to raise again (a deadline, a review, a decision still
 *                 open), each with the day it becomes worth raising. Facts too, never orders:
 *                 they remind the agent to ask, the way a teammate who remembers would.
 *
 * Everything else on the page is read as notes too, and never written by the agent.
 */

/** About thirty notes of about three hundred characters is plenty for a short-lived memory. */
export const MAX_MEMORY_NOTES = 30;
export const MAX_NOTE_CHARS = 300;
/** A short list: a teammate keeps a handful of things in mind, not a backlog. */
export const MAX_FOLLOW_UPS = 15;
/** How much of the prompt follow-ups may take before notes: about a dozen lines. */
const FOLLOW_UP_PROMPT_CHARS = 2400;
/** What a run's system prompt takes from the page, all sections together. */
export const PROMPT_PAGE_CHARS = 6000;
const PERSONALITY_CHARS = 2500;
const OTHER_CHARS = 600;

export type MemoryNote = { id: string; text: string };
/** A follow-up as the prompt shows it: due when its day has come (or it has no day). */
export type FollowUp = MemoryNote & { due: boolean };

export type AgentPageSections = {
  /** Personality as markdown, without the scaffold's placeholder line. */
  personality: string;
  /** Memory, one note per block, oldest first. */
  notes: MemoryNote[];
  /** Anything on the page outside both sections, as markdown. */
  other: string;
  /** The block to add a note after: the last of Memory's blocks, or its heading. Null: no Memory heading. */
  memoryAnchor: string | null;
  /** Ids of Memory's own blocks, notes or not (the heading is not one of them). */
  memoryBlockIds: Set<string>;
  /** Follow-ups, one per block, oldest first. */
  followUps: MemoryNote[];
  /** The block to add a follow-up after. Null: no Follow-ups heading. */
  followUpsAnchor: string | null;
};

const plain = (block: Block): string =>
  [inlineToPlain(block.content), ...(block.children ?? []).map(plain)]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

const headingLevel = (block: Block): number => {
  const level = Number(block.props?.level);
  return Number.isFinite(level) && level >= 1 ? level : 1;
};

const isPlaceholder = (block: Block): boolean => {
  const text = plain(block);
  return (
    text === PERSONALITY_PLACEHOLDER ||
    text === MEMORY_PLACEHOLDER ||
    text === FOLLOW_UPS_PLACEHOLDER
  );
};

/** Splits a page's blocks into Personality, Memory, Follow-ups and the rest. */
export function parseAgentPage(blocks: Block[]): AgentPageSections {
  type Section = "personality" | "memory" | "followUps" | "other";
  let section: Section = "other";
  let sectionLevel = 0;
  let seenPersonality = false;
  let seenMemory = false;
  let seenFollowUps = false;
  const followUps: MemoryNote[] = [];
  let followUpsAnchor: string | null = null;
  const personality: Block[] = [];
  const other: Block[] = [];
  const notes: MemoryNote[] = [];
  const memoryBlockIds = new Set<string>();
  let memoryAnchor: string | null = null;

  for (const block of blocks ?? []) {
    if (block.type === "heading") {
      const title = plain(block).toLowerCase();
      const level = headingLevel(block);
      if (title === PERSONALITY_HEADING.toLowerCase() && !seenPersonality) {
        seenPersonality = true;
        section = "personality";
        sectionLevel = level;
        continue;
      }
      if (title === MEMORY_HEADING.toLowerCase() && !seenMemory) {
        seenMemory = true;
        section = "memory";
        sectionLevel = level;
        memoryAnchor = block.id;
        continue;
      }
      if (title === FOLLOW_UPS_HEADING.toLowerCase() && !seenFollowUps) {
        seenFollowUps = true;
        section = "followUps";
        sectionLevel = level;
        followUpsAnchor = block.id;
        continue;
      }
      // A smaller heading stays inside the section it sits in; an equal or bigger one ends it.
      if (section !== "other" && level <= sectionLevel) section = "other";
    }
    if (section === "memory") {
      memoryBlockIds.add(block.id);
      memoryAnchor = block.id;
      const text = plain(block);
      if (text && !isPlaceholder(block)) notes.push({ id: block.id, text });
    } else if (section === "followUps") {
      followUpsAnchor = block.id;
      const text = plain(block);
      if (text && !isPlaceholder(block)) followUps.push({ id: block.id, text });
    } else if (section === "personality") {
      if (!isPlaceholder(block)) personality.push(block);
    } else other.push(block);
  }
  return {
    personality: blocksToMarkdown(personality).trim(),
    notes,
    other: blocksToMarkdown(other).trim(),
    memoryAnchor,
    memoryBlockIds,
    followUps,
    followUpsAnchor,
  };
}

/** The stored body of a page, as blocks. */
export async function storedBlocks(pageId: string): Promise<Block[]> {
  const doc = await db().query.pageDocuments.findFirst({
    columns: { snapshotJson: true },
    where: eq(pageDocuments.pageId, pageId),
  });
  return (Array.isArray(doc?.snapshotJson) ? doc.snapshotJson : []) as Block[];
}

// ---------------------------------------------------------------------------------------------
// Notes

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "15 Nov 2026" */
export const noteDate = (at = new Date()): string =>
  `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;

/**
 * A note as one short line of plain text, or a reason it can't be kept. No markdown is
 * interpreted (a note is stored as text), and no more than `MAX_NOTE_CHARS` is accepted rather
 * than quietly cut, so the agent learns to be brief.
 */
export function cleanNote(raw: unknown): { ok: true; text: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "Give the note as text." };
  // Control characters (and so line breaks) become spaces: a note is one line.
  const text = raw
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return { ok: false, error: "The note is empty." };
  if (text.length > MAX_NOTE_CHARS)
    return {
      ok: false,
      error: `That note is ${text.length} characters. Keep each one under ${MAX_NOTE_CHARS}: one short fact, in your own words.`,
    };
  return { ok: true, text };
}

export const noteBlock = (id: string, text: string): Block => ({
  id,
  type: "bulletListItem",
  props: {},
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

const headingBlock = (id: string, text: string): Block => ({
  id,
  type: "heading",
  props: { level: 2 },
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

/** The memory heading again, for a page whose heading someone deleted. */
export const memoryHeadingBlock = (id: string): Block => headingBlock(id, MEMORY_HEADING);

/** The follow-ups heading, for a page made before there were follow-ups (or one deleted). */
export const followUpsHeadingBlock = (id: string): Block => headingBlock(id, FOLLOW_UPS_HEADING);

// ---------------------------------------------------------------------------------------------
// Follow-ups

const MONTH_INDEX = new Map(MONTHS.map((m, i) => [m, i]));

/** How far ahead a follow-up may be set: a teammate's horizon, not a calendar. */
const FOLLOW_UP_HORIZON_DAYS = 366;

/**
 * The day to raise a follow-up, from `yyyy-mm-dd`. Unset is "next time": due straight away. A day
 * that has passed is today; one further ahead than a year, or not a real date, is refused.
 */
export function followUpDay(
  raw: unknown,
  now = new Date(),
): { ok: true; day: Date | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, day: null };
  const match = typeof raw === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim()) : null;
  const day = match ? new Date(Date.UTC(+match[1]!, +match[2]! - 1, +match[3]!)) : null;
  if (!day || day.getUTCDate() !== +match![3]! || day.getUTCMonth() !== +match![2]! - 1)
    return { ok: false, error: "Give the day to bring it up as yyyy-mm-dd, or leave it out." };
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (day.getTime() - today > FOLLOW_UP_HORIZON_DAYS * 86_400_000)
    return { ok: false, error: "That is more than a year away. Pick a day within the next year." };
  return { ok: true, day: day.getTime() < today ? new Date(today) : day };
}

/** "From 18 Nov 2026 · Ask Thomas how the review went (noted 15 Nov 2026)" */
export const followUpText = (topic: string, day: Date | null, noted = new Date()): string =>
  `${day ? `From ${noteDate(day)} · ` : ""}${topic} (noted ${noteDate(noted)})`;

/**
 * Whether a follow-up's day has come: one that starts "From <day> ·" is due from that day, and
 * anything else (no day, or a person's own wording) is due now.
 */
export function followUpDue(text: string, now = new Date()): boolean {
  const match = /^From (\d{1,2}) ([A-Z][a-z]{2}) (\d{4})\s*·/.exec(text);
  const month = match ? MONTH_INDEX.get(match[2]!) : undefined;
  if (!match || month === undefined) return true;
  const day = Date.UTC(+match[3]!, month, +match[1]!);
  return day <= Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

/** The topic of a follow-up without its day and note date, to spot one already kept. */
export const followUpBody = (text: string): string =>
  text
    .replace(/^From \d{1,2} [A-Z][a-z]{2} \d{4}\s*·\s*/, "")
    .replace(/\s*\(noted [^)]*\)\s*$/, "")
    .trim()
    .toLowerCase();

/** The part of a note after its date, to compare notes without the date getting in the way. */
export const noteBody = (text: string): string =>
  text
    .replace(/^\d{1,2} [A-Z][a-z]{2} \d{4}\s*[:·—-]\s*/, "")
    .trim()
    .toLowerCase();

// ---------------------------------------------------------------------------------------------
// The stored snapshot, for when the page's live document can't take an edit (an object that isn't
// running, as under `next dev`). The two edits memory makes, on top-level blocks only.

export type SnapshotEdit =
  | { op: "insert_after"; blockId: string; blocks: Block[] }
  | { op: "append"; blocks: Block[] }
  | { op: "delete"; blockId: string };

export function applySnapshotEdit(blocks: Block[], edit: SnapshotEdit): Block[] | null {
  if (edit.op === "append") return [...blocks, ...edit.blocks];
  const at = blocks.findIndex((b) => b.id === edit.blockId);
  if (at === -1) return null;
  if (edit.op === "delete") return blocks.filter((_, i) => i !== at);
  return [...blocks.slice(0, at + 1), ...edit.blocks, ...blocks.slice(at + 1)];
}

// ---------------------------------------------------------------------------------------------
// The prompt

function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const newline = head.lastIndexOf("\n");
  return `${(newline > max * 0.6 ? head.slice(0, newline) : head).trimEnd()} …`;
}

/**
 * What the system prompt takes from the page, capped at about `PROMPT_PAGE_CHARS`: Personality
 * and the rest cut from the end, Memory keeping its newest notes. `null` when there is nothing
 * to say, so an untouched page adds nothing.
 */
export function pageForPrompt(
  sections: AgentPageSections,
  options: {
    audience: string | null;
    withIds: boolean;
    includeMemory: boolean;
    /** For which follow-ups are due. */
    now?: Date;
  },
): AgentPagePrompt | null {
  const personality = cut(sections.personality, PERSONALITY_CHARS);
  const other = options.includeMemory ? cut(sections.other, OTHER_CHARS) : "";
  const lineFor = (n: MemoryNote) => (options.withIds ? `⟦b:${n.id}⟧ ${n.text}` : n.text);
  let room = Math.max(0, PROMPT_PAGE_CHARS - personality.length - other.length);
  // Follow-ups before notes, the due ones first: they are what a run should act on.
  const followUps: FollowUp[] = [];
  let followRoom = Math.min(room, FOLLOW_UP_PROMPT_CHARS);
  const listed = (options.includeMemory ? sections.followUps : [])
    .map((f) => ({ ...f, due: followUpDue(f.text, options.now) }))
    .sort((a, b) => Number(b.due) - Number(a.due));
  for (const f of listed) {
    const cost = lineFor(f).length + 8;
    if (cost > followRoom) break;
    followRoom -= cost;
    room -= cost;
    followUps.push(f);
  }
  const kept: MemoryNote[] = [];
  const all_ = options.includeMemory ? sections.notes : [];
  for (let i = all_.length - 1; i >= 0; i--) {
    const cost = lineFor(all_[i]!).length + 1;
    if (cost > room) break;
    room -= cost;
    kept.unshift(all_[i]!);
  }
  if (!personality && !other && !all_.length && !followUps.length && !options.audience) return null;
  return {
    personality,
    notes: kept,
    followUps,
    other,
    audience: options.audience,
    withIds: options.withIds,
    leftOut: all_.length - kept.length,
  };
}

/**
 * Who reads an agent's page, in the words a prompt uses. From its shares: "everyone in this
 * workspace" when it is shared with the workspace, otherwise its creator, the workspace's owners
 * and admins and whoever else it was shared with by name.
 */
export function describeAudience(input: {
  everyone: boolean;
  published: boolean;
  /** People it is shared with by name, other than owners and admins. */
  named: number;
}): string {
  if (input.published) return "anyone on the web, because the page is published";
  if (input.everyone) return "everyone in this workspace";
  const base = "its creator and the workspace’s owners and admins";
  return input.named > 1
    ? `${base}, and ${input.named - 1} ${input.named === 2 ? "other person" : "other people"} it is shared with`
    : base;
}

// ---------------------------------------------------------------------------------------------
// Who reads the page, and whether they may read what the run read

export type PageAudience = {
  /** Owners and admins, and anyone the page is shared with by name. */
  userIds: string[];
  /** Shared with everyone in the workspace (members; guests only by name). */
  allMembers: boolean;
  /** Open to the web, so there is no list of readers to check against. */
  published: boolean;
  /** How many people it is shared with by name (its creator is one). */
  named: number;
};

/**
 * Everyone who can open an agent's page, worked out from its shares rather than by asking the
 * resolver about every member. An agent page is in no teamspace and is no one's Private page, so
 * who opens it is exactly: owners and admins by role, anyone with a share naming them, and, when
 * there is an "everyone" share, every member. Guests open it only by name.
 */
export async function pageAudience(workspaceId: string, pageId: string): Promise<PageAudience> {
  const shares = await all<{ subject_type: string; subject_id: string }>(
    "SELECT subject_type, subject_id FROM page_shares WHERE page_id = ?",
    [pageId],
  );
  const published =
    shares.some((s) => s.subject_type === "public") ||
    !!(await first("SELECT 1 AS ok FROM published_pages WHERE page_id = ?", [pageId]));
  const staff = await all<{ user_id: string }>(
    "SELECT user_id FROM workspace_members WHERE workspace_id = ? AND status = 'active' AND role IN ('owner','admin')",
    [workspaceId],
  );
  const named = shares.filter((s) => s.subject_type === "user").map((s) => s.subject_id);
  const active = await activeMemberIds(workspaceId, named);
  const nameable = named.filter((id) => active.has(id));
  const userIds = [...new Set([...staff.map((s) => s.user_id), ...nameable])];
  return {
    userIds,
    named: nameable.length,
    allMembers: shares.some((s) => s.subject_type === "everyone"),
    published,
  };
}

/** Pages a few people at a time, so a page most of them can't open fails on the first batch. */
const CHECK_BATCH = 8;

async function allCanView(pageId: string, userIds: string[]): Promise<boolean> {
  for (const slice of chunked(userIds, CHECK_BATCH))
    if ((await usersWhoCanView(pageId, slice)).size < new Set(slice).size) return false;
  return true;
}

/**
 * Can every member of the workspace open this page? Answered from where the page sits before
 * anyone is asked: a page that is not under someone's Private page, and is either shared with
 * everyone or in a teamspace that is not private, is open to every member. Anything else is
 * checked person by person, which stops at the first who can't.
 */
export async function everyMemberCanOpen(workspaceId: string, pageId: string): Promise<boolean> {
  const scope = await shareScope(pageId);
  if (!scope.private) {
    if (
      await first(
        "SELECT 1 AS ok FROM page_shares WHERE page_id = ? AND subject_type = 'everyone'",
        [pageId],
      )
    )
      return true;
    if (scope.teamspaceId) {
      const space = await first<{ access: string }>(
        "SELECT access FROM teamspaces WHERE id = ? AND workspace_id = ?",
        [scope.teamspaceId, workspaceId],
      );
      if (space && space.access !== "private") return true;
    }
  }
  const members = await all<{ user_id: string }>(
    "SELECT user_id FROM workspace_members WHERE workspace_id = ? AND status = 'active' AND role <> 'guest' ORDER BY user_id",
    [workspaceId],
  );
  return allCanView(
    pageId,
    members.map((m) => m.user_id),
  );
}

export type MemoryGuard = { ok: true } | { ok: false; message: string };

/**
 * May the agent write down something from this run? Not if anyone who can open its page cannot
 * open a page the run read, since the note could carry that page's words to them; and not if
 * the page is published, since then "anyone who can read it" is everyone.
 */
export async function memoryGuard(input: {
  workspaceId: string;
  agentPageId: string;
  read: Iterable<string>;
}): Promise<MemoryGuard> {
  const audience = await pageAudience(input.workspaceId, input.agentPageId);
  if (audience.published)
    return {
      ok: false,
      message:
        "Your page is published to the web, so anyone could read what you remember. Don’t store notes until it is unpublished.",
    };
  const ids = [...new Set(input.read)].filter((id) => id !== input.agentPageId);
  if (!ids.length) return { ok: true };
  const found: { id: string; title: string | null }[] = [];
  for (const slice of chunked(ids, 80))
    found.push(
      ...(await all<{ id: string; title: string | null }>(
        `SELECT id, title FROM pages WHERE workspace_id = ? AND id IN (${placeholders(slice)})`,
        [input.workspaceId, ...slice],
      )),
    );
  for (const page of found) {
    const open =
      (await allCanView(page.id, audience.userIds)) &&
      (!audience.allMembers || (await everyMemberCanOpen(input.workspaceId, page.id)));
    if (!open)
      return {
        ok: false,
        message: `Not remembered: this run read “${page.title || "Untitled"}”, which not everyone who can open your page can open, so a note could show it to them. Remember something from a run that only used pages they can all see.`,
      };
  }
  return { ok: true };
}

/** Page ids that appear in text (a prompt, an earlier turn): 26 characters of an id alphabet. */
export function idsInText(text: string, into: Set<string>): void {
  for (const match of text.matchAll(/\b[0-9A-HJKMNP-TV-Z]{26}\b/g)) into.add(match[0]);
}
