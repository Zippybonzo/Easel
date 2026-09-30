import { callout, databaseBlock, h, p } from "./build";
import type { BuiltInTemplate } from "./types";

export const readingList: BuiltInTemplate = {
  id: "reading-list",
  category: "personal",
  name: "Reading list",
  description: "Track books and articles from queue to finished.",
  emoji: "📚",
  title: "Reading list",
  blocks: [
    callout("Add anything you want to read. Move it along as you go.", "📚", "purple"),
    databaseBlock("reading", "Reading list"),
    h(2, "Reflections"),
    p("Jot down what stuck with you."),
  ],
  databases: [
    {
      key: "reading",
      title: "Reading list",
      layout: "gallery",
      properties: [
        {
          name: "Status",
          type: "status",
          options: [
            { name: "To read", color: "gray", group: "todo" },
            { name: "Reading", color: "blue", group: "in_progress" },
            { name: "Finished", color: "green", group: "complete" },
          ],
        },
        { name: "Author", type: "text" },
        {
          name: "Type",
          type: "select",
          options: [
            { name: "Book", color: "orange" },
            { name: "Article", color: "purple" },
            { name: "Paper", color: "pink" },
          ],
        },
        { name: "Finished on", type: "date" },
        { name: "Link", type: "url" },
      ],
      extraViews: [
        { name: "Table", layout: "table" },
        { name: "Board", layout: "board" },
      ],
      rows: [
        { title: "The Pragmatic Programmer", values: { Status: "Reading", Type: "Book" } },
        { title: "How Buildings Learn", values: { Status: "To read", Type: "Book" } },
        { title: "Choosing boring technology", values: { Status: "Finished", Type: "Article" } },
      ],
    },
  ],
};
