import { agentArtIcon } from "../agent-avatar";
import { type AgentDraftState, blankAgent, browserTimezone, newTriggerId } from "./lib";

export type AgentTemplate = {
  id: string;
  icon: string;
  name: string;
  blurb: string;
  build: () => AgentDraftState;
};

const base = (
  patch: Partial<AgentDraftState> & {
    toolsets?: AgentDraftState["config"]["toolsets"];
    starters?: string[];
  },
): AgentDraftState => {
  const b = blankAgent();
  const { toolsets, starters, ...rest } = patch;
  return {
    ...b,
    ...rest,
    config: { ...b.config, ...(toolsets ? { toolsets } : {}), ...(starters ? { starters } : {}) },
  };
};

/** Starting points that are useful as they are. Each opens in the editor to be adjusted. */
export const AGENT_TEMPLATES: AgentTemplate[] = [
  {
    id: "digest",
    icon: agentArtIcon("calendar", "blue"),
    name: "Weekly digest",
    blurb: "Summarises what changed in a teamspace and posts it as a page.",
    build: () =>
      base({
        name: "Weekly digest",
        icon: agentArtIcon("calendar", "blue"),
        description: "Every Monday, writes up what changed in the workspace last week.",
        instructions:
          "Each Monday, look at the pages that were created or edited in the last seven days. Write a short digest page titled with this week's date: a few lines on what moved, then a list of pages worth a look with a sentence on why. Keep it under 300 words and do not invent anything that is not on a page. If nothing changed, do not create a page.",
        toolsets: ["search", "read", "write_pages"],
        triggers: [
          {
            id: newTriggerId(),
            type: "schedule",
            every: "week",
            weekday: 1,
            hour: 9,
            timezone: browserTimezone(),
          },
        ],
      }),
  },
  {
    id: "triage",
    icon: agentArtIcon("check", "orange"),
    name: "Triage new rows",
    blurb: "Fills in category and priority when someone adds a row to a database.",
    build: () =>
      base({
        name: "Row triage",
        icon: agentArtIcon("check", "orange"),
        description: "Reads each new database row and sets its category and priority.",
        instructions:
          "When a row is added, read it and set its category and priority properties from what it says. Only use values that already exist as options. If it is unclear, leave the property empty and add one line to the row saying what is missing. Never change a row's title.",
        toolsets: ["search", "read", "write_databases"],
        triggers: [],
      }),
  },
  {
    id: "actions",
    icon: agentArtIcon("pencil", "green"),
    name: "Meeting notes action items",
    blurb: "Pulls action items out of meeting notes and tells their owner.",
    build: () =>
      base({
        name: "Action items",
        icon: agentArtIcon("pencil", "green"),
        description: "Finds action items in new meeting notes and lists them at the top.",
        instructions:
          "When a meeting-notes page is created, read it and write an Action items section at the top: one line per item, with who owns it and any date mentioned. Only include things someone clearly committed to. If there are none, say so in one line and stop.",
        toolsets: ["search", "read", "write_pages", "notify"],
        triggers: [{ id: newTriggerId(), type: "page_created" }],
      }),
  },
  {
    id: "stale",
    icon: agentArtIcon("sprout", "teal"),
    name: "Stale page reviewer",
    blurb: "Checks in each week and tells you about pages nobody has touched in months.",
    build: () =>
      base({
        name: "Stale page reviewer",
        icon: agentArtIcon("sprout", "teal"),
        description: "Checks in weekly and flags pages that look out of date.",
        instructions:
          "Look for pages that have not been edited in more than six months and that other pages still link to. Pick the three most important. Message the person who last edited each one asking whether it is still right, with a link. If nothing qualifies, do nothing.",
        toolsets: ["search", "read", "notify", "messages"],
        triggers: [
          {
            id: newTriggerId(),
            type: "schedule",
            every: "week",
            weekday: 1,
            hour: 10,
            timezone: browserTimezone(),
            checkIn: true,
          },
        ],
      }),
  },
  {
    id: "qa",
    icon: agentArtIcon("book", "purple"),
    name: "Wiki Q&A",
    blurb: "Answers questions from your wiki, with the pages it used.",
    build: () =>
      base({
        name: "Wiki Q&A",
        icon: agentArtIcon("book", "purple"),
        description: "Answers questions about how things work here, from the pages people can see.",
        instructions:
          "Answer questions using only what you find in the workspace. Search first, read the best pages, and answer in a few plain sentences, naming the pages you used. If the pages do not say, say you could not find it and suggest who might know. Do not guess.",
        toolsets: ["search", "read"],
        starters: [
          "How do I request time off?",
          "Where is the onboarding checklist?",
          "What did we decide about pricing?",
        ],
        triggers: [],
      }),
  },
];
