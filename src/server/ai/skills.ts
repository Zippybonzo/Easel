import { forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { all, db } from "../db/client";
import { aiSkills } from "../db/schema";
import type { ResolvedAi } from "./config";

/**
 * Skills: "that thing you always ask the agent to do", saved once and used on command. A skill
 * is a name, a line on when to use it, and instructions. The agent always sees every usable
 * skill's name and description (cheap) and loads a skill's instructions only when it uses one.
 *
 * A skill is private to its owner unless shared with the workspace, which needs `canBuild`.
 * Only the owner (or a workspace admin, for shared ones) can change or delete it.
 */

export type SkillDTO = {
  id: string;
  name: string;
  description: string;
  instructions: string;
  icon: string | null;
  shared: boolean;
  ownerId: string;
  mine: boolean;
  canEdit: boolean;
  updatedAt: string;
};

type Row = {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  instructions: string;
  icon: string | null;
  shared: number;
  updated_at: string;
};

const isAdmin = (ai: ResolvedAi) => ai.role === "owner" || ai.role === "admin";

const toDTO = (row: Row, userId: string, ai: ResolvedAi): SkillDTO => ({
  id: row.id,
  name: row.name,
  description: row.description,
  instructions: row.instructions,
  icon: row.icon,
  shared: !!row.shared,
  ownerId: row.owner_id,
  mine: row.owner_id === userId,
  canEdit: row.owner_id === userId || (!!row.shared && isAdmin(ai)),
  updatedAt: row.updated_at,
});

/** The person's own skills and the workspace's shared ones, by name. Two indexed reads. */
export async function listSkills(ai: ResolvedAi, userId: string): Promise<SkillDTO[]> {
  const rows = await all<Row>(
    `SELECT id, owner_id, name, description, instructions, icon, shared, updated_at FROM ai_skills
     WHERE workspace_id = ? AND (owner_id = ? OR shared = 1)
     ORDER BY name COLLATE NOCASE LIMIT 200`,
    [ai.workspaceId, userId],
  );
  return rows.map((row) => toDTO(row, userId, ai));
}

export async function getSkill(ai: ResolvedAi, userId: string, id: string): Promise<SkillDTO> {
  const row = await db().query.aiSkills.findFirst({
    where: and(eq(aiSkills.id, id), eq(aiSkills.workspaceId, ai.workspaceId)),
  });
  // Someone else's private skill is as invisible as one that does not exist.
  if (!row || (row.ownerId !== userId && !row.shared)) throw notFound("Skill not found");
  return toDTO(
    {
      id: row.id,
      owner_id: row.ownerId,
      name: row.name,
      description: row.description,
      instructions: row.instructions,
      icon: row.icon,
      shared: row.shared,
      updated_at: row.updatedAt,
    },
    userId,
    ai,
  );
}

export const skillInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(""),
  instructions: z.string().trim().min(1).max(8000),
  icon: z.string().trim().max(16).nullable().optional(),
  shared: z.boolean().default(false),
});
export type SkillInput = z.infer<typeof skillInputSchema>;

export async function createSkill(
  ai: ResolvedAi,
  userId: string,
  input: SkillInput,
): Promise<SkillDTO> {
  if (input.shared && !ai.canBuild) throw forbidden("Only workspace admins can share skills here");
  const now = nowIso();
  const id = newId();
  await db()
    .insert(aiSkills)
    .values({
      id,
      workspaceId: ai.workspaceId,
      ownerId: userId,
      name: input.name,
      description: input.description,
      instructions: input.instructions,
      icon: input.icon ?? null,
      shared: input.shared ? 1 : 0,
      createdAt: now,
      updatedAt: now,
    });
  return getSkill(ai, userId, id);
}

export async function updateSkill(
  ai: ResolvedAi,
  userId: string,
  id: string,
  input: Partial<SkillInput>,
): Promise<SkillDTO> {
  const current = await getSkill(ai, userId, id);
  if (!current.canEdit) throw forbidden("Only the person who made this skill can change it");
  if (input.shared !== undefined && input.shared !== current.shared && !ai.canBuild)
    throw forbidden("Only workspace admins can share skills here");
  // Only the owner decides whether their skill is shared.
  if (input.shared !== undefined && input.shared !== current.shared && !current.mine)
    throw forbidden("Only the person who made this skill can change who sees it");
  await db()
    .update(aiSkills)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
      ...(input.icon !== undefined ? { icon: input.icon ?? null } : {}),
      ...(input.shared !== undefined ? { shared: input.shared ? 1 : 0 } : {}),
      updatedAt: nowIso(),
    })
    .where(eq(aiSkills.id, id));
  return getSkill(ai, userId, id);
}

export async function deleteSkill(ai: ResolvedAi, userId: string, id: string): Promise<void> {
  const current = await getSkill(ai, userId, id);
  if (!current.canEdit) throw forbidden("Only the person who made this skill can delete it");
  await db().delete(aiSkills).where(eq(aiSkills.id, id));
}

/** Well-made starting points shown on the Skills tab; picking one fills the editor. */
export const SKILL_TEMPLATES: Omit<SkillInput, "shared">[] = [
  {
    name: "Meeting notes",
    icon: "🗒️",
    description:
      "Turn rough meeting notes or a transcript into clean notes with decisions and action items.",
    instructions: [
      "Turn the notes the person gives you (or the page they point to) into meeting notes.",
      "Structure: a one-line summary, then **Decisions**, **Action items** (as to-dos, each with an owner and a date when one is mentioned) and **Open questions**.",
      "Keep their wording for decisions. Leave out small talk. Don't invent owners or dates.",
      "If they are on a page, offer to put the notes on that page; otherwise create a page titled with the meeting's topic and date.",
    ].join("\n"),
  },
  {
    name: "Weekly update",
    icon: "📈",
    description: "Draft a weekly status update from what changed in the workspace this week.",
    instructions: [
      "Write a weekly update for the person's team.",
      "Search the workspace for pages and database rows edited in the last 7 days that relate to the area they name. Read the most relevant ones.",
      "Sections: **Shipped**, **In progress**, **Blocked or at risk**, **Next week**. One line per item, linking to its page with a citation.",
      "Plain, specific, no filler. If a section has nothing, say “Nothing this week”.",
    ].join("\n"),
  },
  {
    name: "Explain like a newcomer",
    icon: "🧭",
    description: "Explain a page, project or term to someone who just joined.",
    instructions: [
      "Explain the topic the person names as if to someone in their first week.",
      "Search first and read the two or three pages that matter most. Start with one sentence on what it is and why it matters, then the key ideas in a short list, then who to ask and which pages to read next, with citations.",
      "Define jargon the first time it appears. Keep it under 250 words unless they ask for more.",
    ].join("\n"),
  },
  {
    name: "Tighten writing",
    icon: "✂️",
    description:
      "Suggest edits that make a page clearer and shorter, without changing what it says.",
    instructions: [
      "Read the page the person is on (with block ids) and suggest edits that make it clearer and shorter.",
      "Cut repetition and filler, prefer short sentences and plain words, fix grammar, keep the author's voice and every fact.",
      "Use suggest_edits so they can accept each change; add a note when the reason isn't obvious. Don't touch headings unless they are unclear.",
    ].join("\n"),
  },
  {
    name: "Turn into tasks",
    icon: "✅",
    description: "Pull the action items out of a page into a task database.",
    instructions: [
      "Find every action item on the page the person points to.",
      "If they name a task database, add a row per item there (Name, plus owner, due date and status when the database has those properties). Otherwise create a database called “Tasks from <page title>” with Name, Owner (text), Due (date) and Status (Not started, In progress, Done).",
      "Don't invent owners or dates. Finish with a short list of what you added.",
    ].join("\n"),
  },
];
