import type { AgentToolset } from "../../../db/schema";
import type { ResolvedAi } from "../../config";
import type { SkillDTO } from "../../skills";
import type { AgentActor, AgentTool } from "../types";
import { searchMessagesTool } from "./messages";
import { generateImageTool, notifyTool, useSkillTool } from "./misc";
import {
  listPagesTool,
  queryDatabaseTool,
  readCommentsTool,
  readHistoryTool,
  readPageTool,
  searchTool,
} from "./read";
import {
  addRowsTool,
  createDatabaseTool,
  createPageTool,
  editPageTool,
  renamePageTool,
  suggestEditsTool,
  trashPageTool,
  updateRowsTool,
} from "./write";

export { ToolError } from "./access";

/**
 * The built-in tools a run gets: only those whose toolset was asked for *and* that the
 * workspace's AI permissions allow. The list is built once per run in a fixed order so the
 * tool definitions sent to the provider are byte-identical on every step (prompt caching).
 */
export function builtinTools(input: {
  ai: ResolvedAi;
  actor: AgentActor;
  toolsets: AgentToolset[];
  skills?: SkillDTO[];
}): { tools: AgentTool[]; webSearch: boolean } {
  const { ai, actor } = input;
  // Guests never get the agent; a run on their behalf can do nothing.
  if (actor.role === "guest") return { tools: [], webSearch: false };
  const want = new Set(input.toolsets);
  const p = ai.settings.permissions;
  const tools: AgentTool[] = [];

  if (want.has("search")) tools.push(searchTool, searchMessagesTool);
  if (want.has("read"))
    tools.push(readPageTool, listPagesTool, queryDatabaseTool, readCommentsTool, readHistoryTool);
  if (want.has("write_pages")) {
    if (p.createPages) tools.push(createPageTool);
    // With review on, changes to existing pages are proposed, never applied.
    if (p.editPages && !p.reviewEdits) tools.push(editPageTool, renamePageTool);
    if (p.editPages || p.reviewEdits) tools.push(suggestEditsTool);
    if (p.trash && !p.reviewEdits) tools.push(trashPageTool);
  }
  if (want.has("write_databases") && p.editDatabases) {
    if (p.createPages) tools.push(createDatabaseTool);
    tools.push(addRowsTool, updateRowsTool);
  }
  if (
    want.has("images") &&
    ai.features.images &&
    ai.models.image.length &&
    (p.editPages || p.createPages) &&
    !p.reviewEdits
  )
    tools.push(generateImageTool);
  if (want.has("notify")) tools.push(notifyTool);
  if (input.skills?.length) tools.push(useSkillTool(input.skills));

  const webSearch = want.has("web") && p.webSearch && ai.grant.caps.webSearch;
  return { tools, webSearch };
}

export const ALL_TOOLSETS: AgentToolset[] = [
  "search",
  "read",
  "write_pages",
  "write_databases",
  "web",
  "images",
  "notify",
];
