import { callout, databaseBlock, h, p } from "./build";
import type { BuiltInTemplate } from "./types";

export const roadmap: BuiltInTemplate = {
  id: "roadmap",
  category: "projects",
  name: "Roadmap",
  description: "Plan initiatives over time with a timeline, table and board.",
  emoji: "🗺️",
  title: "Roadmap",
  blocks: [
    callout("Every initiative has a date range, an owner and a status.", "🗺️", "blue"),
    h(2, "Themes"),
    p("The two or three bets this roadmap is organised around."),
    h(2, "Initiatives"),
    databaseBlock("initiatives", "Initiatives"),
  ],
  databases: [
    {
      key: "initiatives",
      title: "Initiatives",
      layout: "timeline",
      properties: [
        {
          name: "Status",
          type: "status",
          options: [
            { name: "Planned", color: "gray", group: "todo" },
            { name: "In progress", color: "blue", group: "in_progress" },
            { name: "Shipped", color: "green", group: "complete" },
          ],
        },
        { name: "Timeline", type: "date" },
        { name: "Owner", type: "person" },
        {
          name: "Area",
          type: "select",
          options: [
            { name: "Product", color: "blue" },
            { name: "Growth", color: "green" },
            { name: "Platform", color: "purple" },
          ],
        },
      ],
      extraViews: [
        { name: "Table", layout: "table" },
        { name: "Board", layout: "board" },
      ],
      rows: [
        {
          title: "Redesign onboarding",
          values: { Status: "In progress", Timeline: "-7d -> +21d", Area: "Product" },
        },
        {
          title: "Launch referrals",
          values: { Status: "Planned", Timeline: "+14d -> +60d", Area: "Growth" },
        },
        {
          title: "Migrate to the new API",
          values: { Status: "Planned", Timeline: "+30d -> +90d", Area: "Platform" },
        },
      ],
    },
  ],
};
