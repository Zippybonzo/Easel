import type { AiModelRef } from "@/ai/types";
import { all } from "../../../db/client";
import { createNotification } from "../../../db/queries/notifications";
import { resolvePagePermission } from "../../../permissions";
import { ASPECT_RATIOS, createAiImage } from "../../images";
import { type SkillDTO, listSkills } from "../../skills";
import type { AgentTool } from "../types";
import { ToolError, pageUrl, requirePageAccess } from "./access";
import { versionBeforeEdit, writeLive } from "./live";

const str = (v: unknown, max = 2000): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

// ---------------------------------------------------------------------------------------------
// Notify

export const notifyTool: AgentTool = {
  name: "notify",
  defer: true,
  group: "People and messages",
  summary: "Send an in-app notification to a workspace member",
  description:
    "Sends an in-app notification to a workspace member (by name), optionally about a page. Use only when the person asked you to tell someone, or when that is your job.",
  parameters: {
    type: "object",
    properties: {
      person: { type: "string", description: "Their name or username." },
      message: { type: "string", description: "One or two sentences." },
      page_id: { type: "string" },
    },
    required: ["person", "message"],
    additionalProperties: false,
  },
  kind: "write",
  label: (args) => `Notifying ${str(args.person, 40) || "someone"}`,
  async run(args, ctx) {
    const who = str(args.person, 80).replace(/^@/, "").toLowerCase();
    const message = str(args.message, 300);
    if (!who || !message) throw new ToolError("Name a person and a message.");
    const candidates = await all<{ id: string; username: string; global_name: string | null }>(
      `SELECT u.id, u.username, u.global_name FROM workspace_members m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ? AND m.status = 'active'
         AND (lower(u.username) = ? OR lower(u.global_name) = ? OR lower(u.global_name) LIKE ? ESCAPE '\\')
       LIMIT 8`,
      // `%` and `_` in a name are letters, not wildcards: “%” must not match everyone.
      [ctx.workspaceId, who, who, `${who.replace(/[\\%_]/g, (c) => `\\${c}`)}%`],
    );
    // “Ada” is Ada, even when an Adam is also a member.
    const exact = candidates.filter(
      (p) => p.username.toLowerCase() === who || p.global_name?.toLowerCase() === who,
    );
    const people = exact.length === 1 ? exact : candidates;
    if (!people.length)
      throw new ToolError(`No one called “${str(args.person, 80)}” is in this workspace.`);
    if (people.length > 1)
      throw new ToolError(
        `More than one person matches: ${people.map((p) => p.global_name || p.username).join(", ")}. Use their full name.`,
      );
    const person = people[0]!;
    let pageId: string | null = null;
    if (args.page_id) {
      const { page } = await requirePageAccess(ctx, args.page_id, "view");
      if ((await resolvePagePermission({ id: person.id } as never, page.id)) === "none")
        throw new ToolError(
          `${person.global_name || person.username} can’t open that page, so it can’t be mentioned.`,
        );
      pageId = page.id;
    }
    const id = await createNotification({
      userId: person.id,
      workspaceId: ctx.workspaceId,
      kind: "automation",
      pageId,
      actorId: ctx.actor.user.id,
      payload: { snippet: message, automationName: ctx.agentId ? "Agent" : "Easel Agent" },
    });
    if (!id) throw new ToolError("That notification couldn’t be sent.");
    const name = person.global_name || person.username;
    return { content: `Notified ${name}.`, detail: `Notified ${name}` };
  },
};

// ---------------------------------------------------------------------------------------------
// Skills

export function useSkillTool(skills: SkillDTO[]): AgentTool {
  return {
    name: "use_skill",
    description:
      "Loads a skill's full instructions. Call it when the person's request matches a skill listed in your instructions, then follow what it says.",
    parameters: {
      type: "object",
      properties: { name: { type: "string", enum: skills.map((s) => s.name).slice(0, 60) } },
      required: ["name"],
      additionalProperties: false,
    },
    kind: "read",
    label: (args) => `Using the ${str(args.name, 60) ? `“${str(args.name, 60)}”` : ""} skill`,
    async run(args, ctx) {
      const name = str(args.name, 120).toLowerCase();
      const known = skills.find((s) => s.name.toLowerCase() === name);
      // Re-read so a skill made private or deleted since the run started is not used.
      const skill = known
        ? (await listSkills(ctx.ai, ctx.actor.user.id)).find((s) => s.id === known.id)
        : undefined;
      if (!skill) throw new ToolError(`No skill called “${str(args.name, 120)}”.`);
      return {
        content: `Skill “${skill.name}”. Follow these instructions for this request:\n\n${skill.instructions}`,
        detail: skill.name,
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Images

export const generateImageTool: AgentTool = {
  name: "generate_image",
  defer: true,
  group: "Building",
  summary: "Generate an image from a description and add it to a page",
  description:
    'Creates an image from a description and adds it to the end of a page. Describe subject, style and mood in one or two sentences. Leave model out to use the workspace\'s default; set it only when the person names one ("flux", "seedream", "gpt image"). If the model asked for can\'t make it, another one may, and the result says which.',
  parameters: {
    type: "object",
    properties: {
      prompt: { type: "string" },
      page_id: { type: "string" },
      aspect_ratio: { type: "string", enum: [...ASPECT_RATIOS] },
      model: {
        type: "string",
        description: "An image model's name or id, only when the person asked for one.",
      },
    },
    required: ["prompt", "page_id"],
    additionalProperties: false,
  },
  kind: "write",
  label: (args) => {
    const prompt = str(args.prompt, 80);
    return prompt ? `Creating “${prompt}”` : "Creating an image";
  },
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.page_id, "edit");
    if (page.kind !== "page") throw new ToolError(`“${page.title}” has no page body.`);
    const prompt = str(args.prompt, 1000);
    if (!prompt) throw new ToolError("Describe the image.");
    const ratio = ASPECT_RATIOS.find((r) => r === args.aspect_ratio) ?? null;
    const asked = str(args.model, 200);
    const model = asked ? matchImageModel(ctx.ai.models.image, asked) : null;
    if (asked && !model)
      throw new ToolError(
        `No image model here matches “${asked}”. This workspace has: ${ctx.ai.models.image.map((m) => m.name).join(", ")}.`,
      );
    // Billed as an image by createAiImage itself; not added to the run's token total.
    const image = await createAiImage({
      ai: ctx.ai,
      userId: ctx.actor.user.id,
      workspaceId: ctx.workspaceId,
      prompt,
      aspectRatio: ratio,
      pageId: page.id,
      model,
      user: ctx.actor.user,
      signal: ctx.signal,
    });
    await versionBeforeEdit(ctx, page.id);
    await writeLive(ctx, page.id, [
      { op: "append", blocks: [{ type: "image", props: { url: image.url, name: image.name } }] },
    ]);
    ctx.emit({
      t: "artifact",
      kind: "image",
      id: image.fileId,
      title: image.name,
      url: pageUrl(page.id),
    });
    const made = image.fellBackFrom
      ? ` ${image.fellBackFrom.name} couldn’t make it, so it was made with ${image.modelName}.`
      : ` Made with ${image.modelName}.`;
    return {
      content: `Added the image to “${page.title}”.${made}`,
      detail: `Added an image to “${page.title}”`,
    };
  },
};

/** The image model someone named: an exact id, else the one whose name or id contains it. */
export function matchImageModel(models: AiModelRef[], asked: string): string | null {
  const want = asked.trim().toLowerCase();
  const exact = models.find((m) => m.id.toLowerCase() === want);
  if (exact) return exact.id;
  const words = want.split(/[\s/_-]+/).filter(Boolean);
  const hay = (m: AiModelRef) => `${m.id} ${m.providerName} ${m.name}`.toLowerCase();
  return models.find((m) => words.every((w) => hay(m).includes(w)))?.id ?? null;
}
