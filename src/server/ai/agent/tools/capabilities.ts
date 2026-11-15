import type { AgentToolset } from "../../../db/schema";
import type { ResolvedAi } from "../../config";
import type { AgentTool } from "../types";
import { calculateTool } from "./calc";
import { findPeopleTool } from "./people";
import { recentActivityTool } from "./recent";
import { viewImageTool } from "./vision";
import { readUrlTool } from "./web";

/**
 * The tools that make an agent aware of the world around the page: the open web, images, exact
 * arithmetic, what changed lately and who people are. They are registered together, at the end
 * of the built-in list, so adding them did not move any older tool and a workspace's cached tool
 * definitions only grow at the tail.
 *
 * - `calculate` is always offered: it reads nothing and costs nothing.
 * - `recent_activity` and `find_people` ride on the search and read toolsets.
 * - `read_url` follows web search: the `web` toolset, the workspace's search-the-web permission
 *   and the grant's web cap. Switching one off switches the other off with it.
 * - `view_image` needs a model that can see. Its page files need the read toolset and its web
 *   addresses need the same web switches as `read_url`.
 */
export function capabilityTools(input: {
  ai: ResolvedAi;
  want: Set<AgentToolset>;
  webSearch: boolean;
  /** The run's model accepts images (`AiModelRef.vision`). */
  vision: boolean;
}): AgentTool[] {
  const { want } = input;
  const tools: AgentTool[] = [calculateTool];
  if (want.has("search") || want.has("read")) tools.push(recentActivityTool, findPeopleTool);
  if (input.webSearch) tools.push(readUrlTool);
  const files = want.has("read");
  if (input.vision && (files || input.webSearch))
    tools.push(viewImageTool({ files, web: input.webSearch }));
  return tools;
}
