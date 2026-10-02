import {
  bullet,
  callout,
  databaseBlock,
  databaseLink,
  embed,
  h,
  image,
  p,
  pageLink,
  todo,
  weightedColumns,
} from "./build";
import type { BuiltInTemplate } from "./types";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

export const studentHub: BuiltInTemplate = {
  id: "student-hub",
  category: "personal",
  name: "Student hub",
  description:
    "A semester dashboard: navigation, classes gallery, weekly timetable, assignments and reminders.",
  emoji: "🍂",
  title: "Fall semester hub",
  settings: { fullWidth: true, cover: "sand" },
  blocks: [
    h(3, "Semester one · sophomore year · University of Example", { background: "brown" }),
    weightedColumns(
      [1, 1.6, 1],
      [
        image("Add a photo for the semester"),
        callout([{ text: "Navigation", bold: true }], "🧭", "gray", [
          databaseLink("assignments"),
          pageLink("planners"),
          pageLink("study-room"),
          pageLink("graduation"),
          pageLink("notes"),
          pageLink("calendar"),
        ]),
        callout([{ text: "Quick links", bold: true }], "🔗", "gray", [
          bullet([{ text: "Student portal", href: "https://example.edu/portal" }]),
          bullet([{ text: "Library", href: "https://example.edu/library" }]),
          bullet([{ text: "Course catalogue", href: "https://example.edu/courses" }]),
          bullet([{ text: "Campus map", href: "https://example.edu/map" }]),
        ]),
      ],
      [h(3, "Classes", { background: "gray" }), databaseBlock("classes", "Classes")],
      [
        embed("", 180),
        callout([{ text: "Reminders!", bold: true }], "⏰", "brown", [
          bullet("Tuition is due on the 15th"),
          bullet("Book an advising slot before week 6"),
        ]),
        embed("spotify", 352),
      ],
    ),
    weightedColumns(
      [1.4, 1],
      [
        h(3, "Weekly timetable", { background: "gray" }),
        databaseBlock("timetable", "Weekly timetable"),
      ],
      [h(3, "Assignments", { background: "gray" }), databaseBlock("assignments", "Assignments")],
    ),
  ],
  pages: [
    {
      key: "planners",
      title: "Planners",
      emoji: "🗓️",
      blocks: [
        callout("Plan the week on Sunday evening and review it on Friday.", "🗓️", "yellow"),
        h(2, "This week"),
        todo("Review lecture notes"),
        todo("Start the next problem set"),
        todo("Email the lab partner"),
        h(2, "Next week"),
        p("Anything that can wait goes here."),
      ],
    },
    {
      key: "study-room",
      title: "Study room",
      emoji: "📚",
      blocks: [
        callout("Deep work blocks: 50 minutes on, 10 minutes off.", "⏳", "blue"),
        h(2, "Focus list"),
        bullet("One task per block"),
        bullet("Phone in another room"),
        h(2, "Resources"),
        p("Paste links to readings, recordings and past papers."),
      ],
    },
    {
      key: "graduation",
      title: "Graduation path",
      emoji: "🎓",
      blocks: [
        h(2, "Requirements"),
        todo("Core modules"),
        todo("Electives"),
        todo("Dissertation or capstone"),
        h(2, "Credits"),
        p("Track credits earned against what the degree needs."),
      ],
    },
    {
      key: "notes",
      title: "Notes",
      emoji: "🗒️",
      blocks: [p("Lecture notes, one sub-page per class.")],
    },
    {
      key: "calendar",
      title: "Calendar",
      emoji: "📆",
      blocks: [
        callout("Paste a shared calendar link below to embed it here.", "📆", "gray"),
        embed("", 600),
      ],
    },
  ],
  databases: [
    {
      key: "classes",
      title: "Classes",
      layout: "gallery",
      viewOptions: { showTitle: false, cardSize: "small" },
      properties: [
        {
          name: "Current grade",
          type: "number",
          config: { format: "percent", showAs: "bar", color: "green", divideBy: 1 },
        },
        { name: "Professor", type: "text" },
        { name: "Room", type: "text" },
      ],
      rows: [
        {
          title: "Calculus II",
          icon: "📐",
          cover: "cobalt",
          values: { "Current grade": "0.91", Professor: "Dr Ahmed", Room: "Hall B 204" },
        },
        {
          title: "Organic chemistry",
          icon: "🧪",
          cover: "moss",
          values: { "Current grade": "0.84", Professor: "Dr Laurent", Room: "Science 1.12" },
        },
        {
          title: "World literature",
          icon: "📖",
          cover: "dusk",
          values: { "Current grade": "0.88", Professor: "Prof. Okafor", Room: "Arts 3.01" },
        },
        {
          title: "Intro to programming",
          icon: "💻",
          cover: "ink",
          values: { "Current grade": "0.95", Professor: "Dr Svensson", Room: "Lab 4" },
        },
        {
          title: "Art history",
          icon: "🎨",
          cover: "peach",
          values: { "Current grade": "0.79", Professor: "Prof. Rossi", Room: "Gallery 2" },
        },
        {
          title: "Psychology 101",
          icon: "🧠",
          cover: "iris",
          values: { "Current grade": "0.86", Professor: "Dr Chen", Room: "Hall A 110" },
        },
      ],
    },
    {
      key: "timetable",
      title: "Weekly timetable",
      layout: "board",
      viewOptions: { showTitle: false },
      properties: [
        {
          name: "Day",
          type: "select",
          options: DAYS.map((name, i) => ({
            name,
            color: ["blue", "green", "yellow", "orange", "purple"][i],
          })),
        },
        { name: "Time", type: "text" },
      ],
      rows: [
        { title: "Calculus II", icon: "📐", values: { Day: "Monday", Time: "09:00 – 10:15" } },
        { title: "World literature", icon: "📖", values: { Day: "Monday", Time: "13:00 – 14:30" } },
        {
          title: "Organic chemistry",
          icon: "🧪",
          values: { Day: "Tuesday", Time: "10:00 – 12:00" },
        },
        {
          title: "Psychology 101",
          icon: "🧠",
          values: { Day: "Wednesday", Time: "11:00 – 12:15" },
        },
        { title: "Calculus II", icon: "📐", values: { Day: "Wednesday", Time: "09:00 – 10:15" } },
        {
          title: "Intro to programming",
          icon: "💻",
          values: { Day: "Thursday", Time: "14:00 – 16:00" },
        },
        { title: "Art history", icon: "🎨", values: { Day: "Friday", Time: "10:30 – 12:00" } },
      ],
    },
    {
      key: "assignments",
      title: "Assignments",
      layout: "list",
      viewOptions: { showTitle: false },
      properties: [
        {
          name: "Status",
          type: "status",
          options: [
            { name: "Not started", color: "gray", group: "todo" },
            { name: "In progress", color: "blue", group: "in_progress" },
            { name: "Submitted", color: "green", group: "complete" },
          ],
        },
        { name: "Due", type: "date" },
        {
          name: "Class",
          type: "select",
          options: [
            { name: "Calculus II", color: "blue" },
            { name: "Organic chemistry", color: "green" },
            { name: "World literature", color: "purple" },
            { name: "Intro to programming", color: "gray" },
          ],
        },
      ],
      extraViews: [{ name: "Table", layout: "table" }],
      rows: [
        {
          title: "Problem set 3",
          icon: "📝",
          values: { Status: "In progress", Due: "+2d", Class: "Calculus II" },
        },
        {
          title: "Lab report: esters",
          icon: "🧪",
          values: { Status: "Not started", Due: "+5d", Class: "Organic chemistry" },
        },
        {
          title: "Essay outline",
          icon: "📖",
          values: { Status: "Submitted", Due: "-1d", Class: "World literature" },
        },
        {
          title: "Project milestone 1",
          icon: "💻",
          values: { Status: "Not started", Due: "+9d", Class: "Intro to programming" },
        },
      ],
    },
  ],
};
