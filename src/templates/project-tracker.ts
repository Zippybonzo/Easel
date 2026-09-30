import { bullet, callout, databaseBlock, h, p } from "./build";
import type { BuiltInTemplate } from "./types";

export const projectTracker: BuiltInTemplate = {
  id: "project-tracker",
  category: "projects",
  name: "Project tracker",
  description: "A brief, milestones and a task database with table and board views.",
  emoji: "🚀",
  title: "Project tracker",
  blocks: [
    callout("One place for the goal, the plan and every task.", "🚀", "blue"),
    h(2, "Overview"),
    p("Describe what this project is and why it matters."),
    bullet([{ text: "Goal: ", bold: true }, "What success looks like"]),
    bullet([{ text: "Owner: ", bold: true }, "Who is accountable"]),
    bullet([{ text: "Target date: ", bold: true }, "When it should ship"]),
    h(2, "Tasks"),
    databaseBlock("tasks", "Tasks"),
    h(2, "Notes"),
    p("Decisions, links and context."),
  ],
  databases: [
    {
      key: "tasks",
      title: "Tasks",
      layout: "table",
      properties: [
        {
          name: "Status",
          type: "status",
          options: [
            { name: "Not started", color: "gray", group: "todo" },
            { name: "In progress", color: "blue", group: "in_progress" },
            { name: "Done", color: "green", group: "complete" },
          ],
        },
        { name: "Assignee", type: "person" },
        { name: "Due", type: "date" },
        {
          name: "Priority",
          type: "select",
          options: [
            { name: "High", color: "red" },
            { name: "Medium", color: "yellow" },
            { name: "Low", color: "gray" },
          ],
        },
      ],
      extraViews: [{ name: "Board", layout: "board" }],
      rows: [
        {
          title: "Write the project brief",
          values: { Status: "Done", Due: "-2d", Priority: "High" },
        },
        {
          title: "Line up the first milestone",
          values: { Status: "In progress", Due: "+3d", Priority: "High" },
        },
        {
          title: "Share progress with the team",
          values: { Status: "Not started", Due: "+7d", Priority: "Medium" },
        },
      ],
    },
  ],
};
