import {
  bullet,
  callout,
  databaseBlock,
  databaseLink,
  divider,
  h,
  p,
  pageLink,
  todo,
  toggle,
  weightedColumns,
} from "./build";
import type { BuiltInTemplate } from "./types";

export const teamHome: BuiltInTemplate = {
  id: "team-home",
  category: "projects",
  name: "Team home",
  description: "A team dashboard: start-here links, rituals, a projects board, meetings and news.",
  emoji: "🏡",
  title: "Team home",
  settings: { fullWidth: true, cover: "aurora", style: { theme: "soft", accent: "blue" } },
  blocks: [
    callout(
      "Welcome. This is where the team keeps its plans, rituals and notes. Start with the links on the left.",
      "👋",
      "blue",
    ),
    weightedColumns(
      [1, 1.8],
      [
        callout([{ text: "Start here", bold: true }], "🧭", "gray", [
          pageLink("onboarding"),
          pageLink("how-we-work"),
          pageLink("directory"),
          databaseLink("meetings"),
        ]),
        callout([{ text: "Rituals", bold: true }], "🔁", "gray", [
          bullet([{ text: "Monday", bold: true }, " · planning, 30 min"]),
          bullet([{ text: "Wednesday", bold: true }, " · demo, 45 min"]),
          bullet([{ text: "Friday", bold: true }, " · retro, 30 min"]),
        ]),
      ],
      [h(3, "Projects", { background: "gray" }), databaseBlock("projects", "Projects")],
    ),
    weightedColumns(
      [1.4, 1],
      [h(3, "Meeting notes", { background: "gray" }), databaseBlock("meetings", "Meeting notes")],
      [
        h(3, "Announcements", { background: "gray" }),
        callout(
          "Release freeze starts Thursday. Merge anything urgent before then.",
          "📣",
          "yellow",
        ),
        toggle("How to post an announcement", [
          p("Add a callout at the top of this column and tag the people who need to act."),
        ]),
        toggle("Where do decisions live?", [
          p("Each project page has a Decisions section. Link to it from the meeting notes."),
        ]),
      ],
    ),
    divider(),
    h(2, "About the team"),
    p("What we do, who we serve and how to reach us."),
  ],
  pages: [
    {
      key: "onboarding",
      title: "Onboarding",
      emoji: "🚀",
      blocks: [
        callout("Your first two weeks, one step at a time.", "🚀", "blue"),
        h(2, "Week one"),
        todo("Get access to the tools"),
        todo("Meet your onboarding buddy"),
        todo("Read How we work"),
        h(2, "Week two"),
        todo("Ship a small change"),
        todo("Join a demo"),
      ],
    },
    {
      key: "how-we-work",
      title: "How we work",
      emoji: "🧩",
      blocks: [
        h(2, "Principles"),
        bullet("Write things down"),
        bullet("Small, frequent releases"),
        bullet("Decisions have an owner and a date"),
        h(2, "Tools"),
        p("Where we chat, where we plan and where the code lives."),
      ],
    },
    {
      key: "directory",
      title: "Team directory",
      emoji: "👥",
      blocks: [p("Who is on the team, what they own and how to reach them.")],
    },
  ],
  databases: [
    {
      key: "projects",
      title: "Projects",
      layout: "board",
      viewOptions: { showTitle: false },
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
        { name: "Owner", type: "person" },
        { name: "Target", type: "date" },
      ],
      extraViews: [{ name: "Timeline", layout: "timeline" }],
      rows: [
        {
          title: "Onboarding revamp",
          icon: "🚀",
          values: { Status: "In progress", Target: "+14d" },
        },
        { title: "Billing settings", icon: "💳", values: { Status: "Planned", Target: "+30d" } },
        { title: "Search speed-ups", icon: "⚡", values: { Status: "Shipped", Target: "-3d" } },
        { title: "Mobile layout", icon: "📱", values: { Status: "In progress", Target: "+7d" } },
      ],
    },
    {
      key: "meetings",
      title: "Meeting notes",
      layout: "list",
      viewOptions: { showTitle: false },
      properties: [
        { name: "Date", type: "date" },
        {
          name: "Type",
          type: "select",
          options: [
            { name: "Planning", color: "blue" },
            { name: "Demo", color: "purple" },
            { name: "Retro", color: "orange" },
          ],
        },
      ],
      rows: [
        { title: "Weekly planning", icon: "🗓️", values: { Date: "-4d", Type: "Planning" } },
        { title: "Demo day", icon: "🎬", values: { Date: "-2d", Type: "Demo" } },
        { title: "Sprint retro", icon: "🔁", values: { Date: "+1d", Type: "Retro" } },
      ],
    },
  ],
};
