import type { AgentToolset } from "../../../db/schema";
import type { ResolvedAi } from "../../config";
import type { SkillDTO } from "../../skills";
import type { AgentActor, AgentTool } from "../types";
import { baseTools } from "./bases";
import { capabilityTools } from "./capabilities";
import { addCommentTool } from "./comments";
import { draftEmailTool, readEmailTool, searchMailTool } from "./mail";
import { followUpTool, forgetTool, rememberTool } from "./memory";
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
import { addViewTool, buildStructureTool } from "./structure";
import { listWatchesTool, stopWatchingTool, watchTool } from "./watch";
import {
  addPropertiesTool,
  addRowsTool,
  createDatabaseTool,
  createPageTool,
  editPageTool,
  movePageTool,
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
  /** The run's model can look at images, which is what offers `view_image`. */
  vision?: boolean;
  /** Easel Agent answering a person in chat: the run that may set up personal watchers. */
  personal?: boolean;
  /** The run has a page of its own it may write notes to (see `agents/page-run.ts`). */
  memory?: boolean;
  /** The person has Mail set up: a personal run can read (and draft in) their mailbox. */
  mail?: boolean;
}): { tools: AgentTool[]; webSearch: boolean } {
  const { ai, actor } = input;
  // Guests never get the agent; a run on their behalf can do nothing.
  if (actor.role === "guest") return { tools: [], webSearch: false };
  const want = new Set(input.toolsets);
  const p = ai.settings.permissions;
  const tools: AgentTool[] = [];

  if (want.has("search")) tools.push(searchTool, searchMessagesTool);
  if (want.has("read"))
    // The base tools come after the older reads, all deferred under "Bases".
    tools.push(
      readPageTool,
      listPagesTool,
      queryDatabaseTool,
      readCommentsTool,
      readHistoryTool,
      ...baseTools,
    );
  if (want.has("write_pages")) {
    if (p.createPages) tools.push(createPageTool);
    // With review on, changes to existing pages are proposed, never applied.
    if (p.editPages && !p.reviewEdits) tools.push(editPageTool, renamePageTool);
    // Review changes how edits arrive, never whether AI may edit: with "Edit pages" off there is
    // nothing to propose. (Comments are feedback, not edits, so review alone still allows them.)
    if (p.editPages) tools.push(suggestEditsTool);
    if (p.trash && !p.reviewEdits) tools.push(trashPageTool);
    // New tools go after the older ones so a workspace's cached tool list shifts as little as
    // it can. Moving rearranges existing pages, so review mode (changes are proposed) has none.
    if (p.editPages && !p.reviewEdits) tools.push(movePageTool);
    // Commenting changes no page: it is how an agent reviews when it may not edit.
    if (p.editPages || p.reviewEdits) tools.push(addCommentTool);
  }
  if (want.has("write_databases") && p.editDatabases) {
    if (p.createPages) tools.push(createDatabaseTool);
    tools.push(addRowsTool, updateRowsTool);
    // A new column changes an existing database's structure, which review mode can't propose.
    // Nor can a new view, which changes how an existing database looks.
    if (!p.reviewEdits) tools.push(addPropertiesTool, addViewTool);
  }
  // A whole structure at once: new pages and databases only (nothing existing is touched, so
  // review mode allows it, as it allows create_page). It needs both kinds of making.
  if (want.has("write_pages") && want.has("write_databases") && p.createPages && p.editDatabases)
    tools.push(buildStructureTool);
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
  // Awareness tools (web pages, images, arithmetic, recent changes, people) come last.
  tools.push(...capabilityTools({ ai, want, webSearch, vision: !!input.vision }));
  // Watching comes after them: a personal watcher is Easel Agent's own, and needs custom agents.
  if (input.personal && ai.features.customAgents && want.has("read")) {
    if (ai.canBuild) tools.push(watchTool);
    tools.push(listWatchesTool, stopWatchingTool);
  }
  // The person's own mail: Easel Agent answering them in chat only (never a custom or
  // scheduled run), reading with "search"/"read", drafting (never sending) with "write_pages".
  if (input.personal && input.mail && (want.has("search") || want.has("read"))) {
    tools.push(searchMailTool, readEmailTool);
    if (want.has("write_pages") && p.createPages) tools.push(draftEmailTool);
  }
  // Memory comes last of all: the agent's own notes on its own page, wherever its toolsets end.
  if (input.memory && p.editPages) tools.push(rememberTool, followUpTool, forgetTool);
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
