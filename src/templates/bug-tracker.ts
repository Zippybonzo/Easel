import { callout, databaseBlock, h, p } from "./build";
import type { BuiltInTemplate } from "./types";

export const bugTracker: BuiltInTemplate = {
  id: "bug-tracker",
  category: "engineering",
  name: "Bug tracker",
  description: "Report, triage and fix bugs with severity and a status board.",
  emoji: "🐞",
  title: "Bug tracker",
  blocks: [
    callout("File every bug here so nothing gets lost. Set severity when you triage.", "🐞", "red"),
    h(2, "How to report a bug"),
    p("Add a row, describe what happened, what you expected and how to reproduce it."),
    databaseBlock("bugs", "Bugs"),
  ],
  databases: [
    {
      key: "bugs",
      title: "Bugs",
      layout: "board",
      properties: [
        {
          name: "Status",
          type: "status",
          options: [
            { name: "Reported", color: "gray", group: "todo" },
            { name: "Triaged", color: "yellow", group: "todo" },
            { name: "In progress", color: "blue", group: "in_progress" },
            { name: "Fixed", color: "green", group: "complete" },
          ],
        },
        {
          name: "Severity",
          type: "select",
          options: [
            { name: "Critical", color: "red" },
            { name: "Major", color: "orange" },
            { name: "Minor", color: "yellow" },
            { name: "Cosmetic", color: "gray" },
          ],
        },
        { name: "Assignee", type: "person" },
        { name: "Reported", type: "created_time" },
        { name: "Affects version", type: "text" },
      ],
      extraViews: [{ name: "Table", layout: "table" }],
      rows: [
        {
          title: "Login fails on expired session",
          values: { Status: "Triaged", Severity: "Major" },
        },
        {
          title: "Tooltip clipped on small screens",
          values: { Status: "Reported", Severity: "Cosmetic" },
        },
      ],
    },
  ],
};
