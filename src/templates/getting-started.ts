import { bullet, callout, databaseBlock, h, p, quote, todo, toggle } from "./build";
import type { BuiltInTemplate } from "./types";

/**
 * The private page every new member finds the first time they open a workspace
 * (src/server/onboarding/starter.ts). Not in the template gallery.
 */
export const gettingStarted: BuiltInTemplate = {
  id: "getting-started",
  category: "personal",
  name: "Getting started",
  description: "A private page that walks a new member through the basics.",
  emoji: "👋",
  title: "Getting started",
  settings: { cover: "peach" },
  blocks: [
    p("This page is yours and only you can see it. Try anything here; you can't break it."),
    h(2, "The basics"),
    todo("Click anywhere below and start typing"),
    todo([
      "Type ",
      { text: "/", code: true },
      " on a new line to add a heading, list, table or anything else",
    ]),
    todo([
      "Press ",
      { text: "⌘K", code: true },
      " (",
      { text: "Ctrl+K", code: true },
      " on Windows) to jump to any page",
    ]),
    todo("Hover over a block and drag ⋮⋮ to move it"),
    todo([
      "Select some text to make it ",
      { text: "bold", bold: true },
      ", add a link or change its colour",
    ]),
    todo("Change the icon and cover at the top of this page"),
    toggle("What else can blocks do?", [
      callout("A callout makes a note stand out. Click its icon to pick another.", "💡", "blue"),
      quote("A quote sets words apart, like this."),
      bullet("A bulleted list keeps things short"),
      bullet("Press Tab to tuck an item under the one above"),
      todo("A to-do you can tick off. Try it."),
    ]),
    h(2, "Organise your work"),
    bullet([
      { text: "Pages inside pages.", bold: true },
      " Type ",
      { text: "/page", code: true },
      " to put a page inside this one.",
    ]),
    bullet([
      { text: "Databases.", bold: true },
      " Lists that can be a table, a board or a calendar, like this one:",
    ]),
    databaseBlock("tasks", "My first tasks"),
    h(2, "Work together"),
    bullet([
      { text: "Share", bold: true },
      " at the top right invites people to a page or publishes it to the web.",
    ]),
    bullet(["Type ", { text: "@", code: true }, " and a name to mention someone and notify them."]),
    bullet([
      "Select some text and choose ",
      { text: "Comment", bold: true },
      " to start a discussion.",
    ]),
    callout(
      "Done with this page? Delete it from the ••• menu at the top right. Templates in the sidebar has more starting points.",
      "🧭",
      "gray",
    ),
  ],
  databases: [
    {
      key: "tasks",
      title: "My first tasks",
      layout: "board",
      properties: [
        {
          name: "Status",
          type: "status",
          options: [
            { name: "To-do", color: "gray", group: "todo" },
            { name: "In progress", color: "blue", group: "in_progress" },
            { name: "Done", color: "green", group: "complete" },
          ],
        },
      ],
      rows: [
        { title: "Explore Easel", values: { Status: "In progress" } },
        { title: "Make your first page", values: { Status: "To-do" } },
        { title: "Invite your team", values: { Status: "To-do" } },
      ],
    },
  ],
};
