import { bullet, callout, h, numbered, p, todo } from "../build";
import {
  url,
  type DatabaseTemplate,
  checkbox,
  createdBy,
  date,
  editedTime,
  feature,
  files,
  formula,
  me,
  money,
  multi,
  notDone,
  number,
  pastDue,
  percent,
  person,
  relation,
  rollup,
  select,
  status,
  statusNamed,
  text,
  uniqueId,
  where,
} from "../database-kit";

const priority = (high = "red", medium = "yellow", low = "green") =>
  select("Priority", [
    ["High", high],
    ["Medium", medium],
    ["Low", low],
  ]);

const tasks: DatabaseTemplate = {
  id: "tasks",
  name: "Tasks Tracker",
  description: "Track every task by status, owner and due date, with a board and your own list.",
  emoji: "✅",
  tint: "green",
  category: "projects",
  keywords: ["todo", "to-do", "kanban", "work", "assignments"],
  sources: [
    {
      key: "tasks",
      title: "Tasks Tracker",
      titleName: "Task name",
      properties: [
        status(
          ["Not started", "default", "todo"],
          ["In progress", "blue", "in_progress"],
          ["Done", "green", "complete"],
        ),
        person("Assignee"),
        date("Due date"),
      ],
      views: [
        { name: "All Tasks", layout: "table", icon: "Star" },
        {
          name: "By Status",
          layout: "board",
          icon: "CircleArrowRight",
          group: { property: "Status" },
          properties: ["Assignee", "Due date", "Priority", "Task type", "Past due"],
        },
        {
          name: "My Tasks",
          layout: "table",
          icon: "User",
          filter: me("Assignee"),
          sorts: [{ property: "Due date", direction: "asc" }],
          properties: [
            "Status",
            "Due date",
            "Priority",
            "Task type",
            "Effort level",
            "Past due",
            "Description",
          ],
        },
      ],
      rows: [
        {
          title: "Improve website copy",
          values: { Status: "Done", Assignee: "@me", "Due date": "-3d" },
        },
        {
          title: "Update help center & FAQ",
          values: { Status: "In progress", Assignee: "@me", "Due date": "+2d" },
        },
        {
          title: "Publish release notes",
          values: { Status: "Not started", Assignee: "@me", "Due date": "+5d" },
        },
        {
          title: "Fix broken sign-up link in welcome email",
          values: { Status: "In progress", "Due date": "-1d" },
        },
        {
          title: "Interview five customers about onboarding",
          values: { Status: "Not started", "Due date": "+9d" },
        },
        {
          title: "Refresh pricing page screenshots",
          values: { Status: "Not started", Assignee: "@me", "Due date": "-2d" },
        },
      ],
      pages: [
        {
          title: "New task",
          icon: "📌",
          values: { Status: "Not started" },
          body: [
            callout("Describe the outcome you want and why it matters.", "💡", "gray"),
            h(3, "Context"),
            p("Links, background and anything someone picking this up should know."),
            h(3, "Steps"),
            todo("First step"),
            todo("Second step"),
            h(3, "Done when"),
            bullet("The change is live and the people who asked for it have seen it"),
          ],
        },
      ],
    },
  ],
  features: [
    feature("priority", "Priority", "Flag", "High, Medium and Low priority labels.", {
      on: true,
      properties: [priority()],
      samples: { Priority: ["Medium", "High", "Low", "High", "Medium", "Low"] },
    }),
    feature("task-type", "Task type", "Tags", "Tag tasks as bugs, feature requests or polish.", {
      on: true,
      properties: [
        multi("Task type", [
          ["Bug", "red"],
          ["Feature request", "blue"],
          ["Polish", "purple"],
          ["Research", "orange"],
        ]),
      ],
      samples: {
        "Task type": ["Polish", "Polish", "Feature request", "Bug", "Research", "Polish"],
      },
    }),
    feature("effort", "Effort level", "Gauge", "Size each task as Small, Medium or Large.", {
      on: true,
      properties: [
        select("Effort level", [
          ["Small", "green"],
          ["Medium", "yellow"],
          ["Large", "red"],
        ]),
      ],
      samples: { "Effort level": ["Small", "Medium", "Small", "Small", "Large", "Small"] },
    }),
    feature("description", "Description", "AlignLeft", "A short summary of each task.", {
      on: true,
      properties: [text("Description")],
      samples: {
        Description: [
          "Tighten the homepage headline and the three feature blurbs.",
          "Answer the ten most common support questions in one place.",
          "Summarise what shipped this sprint for customers.",
          "The button points at the old /join URL.",
          "Find out where new teams get stuck in their first week.",
          "Swap in screenshots of the new editor.",
        ],
      },
    }),
    feature("updated", "Updated at", "History", "When each task was last edited.", {
      properties: [editedTime("Updated at")],
    }),
    feature("past-due", "Past due", "AlarmClock", "Flags open tasks whose due date has passed.", {
      properties: [pastDue("Due date")],
    }),
    feature("attachments", "Attach file", "Paperclip", "A place for files and images.", {
      properties: [files("Attachments")],
    }),
  ],
};

const projects: DatabaseTemplate = {
  id: "projects",
  name: "Projects",
  description: "Plan projects on a timeline, follow them by status and see the ones you own.",
  emoji: "🚀",
  tint: "blue",
  category: "projects",
  keywords: ["portfolio", "timeline", "gantt", "planning"],
  sources: [
    {
      key: "projects",
      title: "Projects",
      titleName: "Project name",
      properties: [
        status(
          ["Planning", "default", "todo"],
          ["In progress", "blue", "in_progress"],
          ["Paused", "yellow", "in_progress"],
          ["Done", "green", "complete"],
          ["Canceled", "red", "complete"],
        ),
        person("Owner"),
        date("Dates"),
      ],
      views: [
        {
          name: "Timeline",
          layout: "timeline",
          icon: "GanttChart",
          date: "Dates",
          options: { zoom: "month", showTable: true },
          properties: ["Status", "Owner"],
        },
        { name: "All Projects", layout: "table", icon: "Star" },
        {
          name: "By Status",
          layout: "board",
          icon: "CircleArrowRight",
          group: { property: "Status" },
          properties: ["Owner", "Dates", "Priority", "Progress"],
        },
        {
          name: "My Projects",
          layout: "table",
          icon: "User",
          filter: where({ property: "Owner", operator: "contains", value: "@me" }, notDone()),
          properties: ["Status", "Dates", "Priority", "Progress", "Health"],
        },
      ],
      rows: [
        {
          title: "Website refresh",
          icon: "🌐",
          values: { Status: "In progress", Owner: "@me", Dates: "-14d -> +21d" },
        },
        {
          title: "Mobile app beta",
          icon: "📱",
          values: { Status: "Planning", Dates: "+10d -> +60d" },
        },
        {
          title: "Customer survey",
          icon: "📊",
          values: { Status: "In progress", Owner: "@me", Dates: "-4d -> +12d" },
        },
        {
          title: "Office move",
          icon: "📦",
          values: { Status: "Paused", Dates: "+20d -> +35d" },
        },
        {
          title: "Brand guidelines v2",
          icon: "🎨",
          values: { Status: "Done", Owner: "@me", Dates: "-60d -> -12d" },
        },
      ],
      pages: [
        {
          title: "New project",
          icon: "🚀",
          values: { Status: "Planning" },
          body: [
            callout("One paragraph: what this project changes and for whom.", "🎯", "blue"),
            h(2, "Goals"),
            bullet("What success looks like, in numbers where possible"),
            h(2, "Milestones"),
            todo("Kick-off"),
            todo("First version in front of users"),
            todo("Launch"),
            h(2, "Risks"),
            bullet("What could slow this down, and the plan if it does"),
            h(2, "Links"),
            p("Designs, specs and related docs."),
          ],
        },
      ],
    },
  ],
  features: [
    feature("priority", "Priority", "Flag", "High, Medium and Low priority labels.", {
      on: true,
      properties: [priority()],
      samples: { Priority: ["High", "High", "Medium", "Low", "Medium"] },
    }),
    feature("team", "Team", "Users", "Which teams are involved.", {
      on: true,
      properties: [
        multi("Team", [
          ["Design", "pink"],
          ["Engineering", "blue"],
          ["Marketing", "orange"],
          ["Operations", "brown"],
        ]),
      ],
      samples: {
        Team: [
          "Design, Engineering",
          "Engineering",
          "Marketing",
          "Operations",
          "Design, Marketing",
        ],
      },
    }),
    feature("progress", "Progress", "Percent", "Percent complete, shown as a bar.", {
      on: true,
      properties: [percent("Progress", "bar")],
      samples: { Progress: ["45%", "5%", "60%", "20%", "100%"] },
    }),
    feature("summary", "Summary", "AlignLeft", "A one-line pitch for each project.", {
      properties: [text("Summary")],
      samples: {
        Summary: [
          "New homepage, pricing and docs navigation.",
          "TestFlight build for the first 200 customers.",
          "Ask 500 customers what to build next.",
          "Move the London team to the new floor.",
          "Colours, type and tone of voice, refreshed.",
        ],
      },
    }),
    feature("health", "Health", "HeartPulse", "On track, at risk or off track.", {
      properties: [
        select("Health", [
          ["On track", "green"],
          ["At risk", "yellow"],
          ["Off track", "red"],
        ]),
      ],
      samples: { Health: ["On track", "At risk", "On track", "Off track", "On track"] },
    }),
    feature("budget", "Budget", "Wallet", "Planned spend per project.", {
      properties: [money("Budget")],
      samples: { Budget: ["12000", "30000", "2500", "8000", "6000"] },
    }),
    feature("updated", "Updated at", "History", "When each project was last edited.", {
      properties: [editedTime("Updated at")],
    }),
  ],
};

const roadmap: DatabaseTemplate = {
  id: "roadmap",
  name: "Product Roadmap",
  description: "Features by quarter, team and status, laid out on a timeline.",
  emoji: "🗺️",
  tint: "pink",
  category: "projects",
  keywords: ["product", "features", "quarter", "planning", "timeline"],
  sources: [
    {
      key: "features",
      title: "Product Roadmap",
      titleName: "Feature",
      properties: [
        status(
          ["Exploring", "default", "todo"],
          ["Planned", "purple", "todo"],
          ["Building", "blue", "in_progress"],
          ["Shipped", "green", "complete"],
        ),
        date("Dates"),
        person("Owner"),
      ],
      views: [
        {
          name: "Timeline",
          layout: "timeline",
          icon: "GanttChart",
          date: "Dates",
          options: { zoom: "month", showTable: true },
          properties: ["Status", "Quarter"],
        },
        {
          name: "By Quarter",
          layout: "board",
          icon: "CalendarRange",
          group: { property: "Quarter" },
          properties: ["Status", "Team", "Impact"],
          requires: ["quarter"],
        },
        {
          name: "By Status",
          layout: "board",
          icon: "CircleArrowRight",
          group: { property: "Status" },
          properties: ["Quarter", "Team", "Owner"],
        },
        { name: "All Features", layout: "table", icon: "Star" },
      ],
      rows: [
        {
          title: "Offline mode",
          values: { Status: "Building", Dates: "-20d -> +25d", Owner: "@me" },
        },
        { title: "Public API", values: { Status: "Planned", Dates: "+30d -> +90d" } },
        {
          title: "Dark mode polish",
          values: { Status: "Shipped", Dates: "-60d -> -25d", Owner: "@me" },
        },
        { title: "SSO for teams", values: { Status: "Building", Dates: "-5d -> +40d" } },
        { title: "Onboarding checklist", values: { Status: "Exploring", Dates: "+60d -> +100d" } },
        { title: "Usage analytics", values: { Status: "Planned", Dates: "+45d -> +120d" } },
      ],
      pages: [
        {
          title: "Feature brief",
          icon: "🧭",
          values: { Status: "Exploring" },
          body: [
            h(2, "Problem"),
            p("Who has this problem, how often, and what it costs them today."),
            h(2, "Proposal"),
            p("The smallest version that solves it."),
            h(2, "Open questions"),
            bullet("What we still need to learn before building"),
            h(2, "Success metric"),
            p("How we will know it worked."),
          ],
        },
      ],
    },
  ],
  features: [
    feature("quarter", "Quarter", "CalendarRange", "Plan by quarter and add a quarter board.", {
      on: true,
      properties: [
        select("Quarter", [
          ["Q3 2026", "gray"],
          ["Q4 2026", "blue"],
          ["Q1 2027", "green"],
          ["Q2 2027", "orange"],
        ]),
      ],
      samples: { Quarter: ["Q4 2026", "Q1 2027", "Q3 2026", "Q4 2026", "Q1 2027", "Q2 2027"] },
    }),
    feature("team", "Team", "Users", "The teams building each feature.", {
      on: true,
      properties: [
        multi("Team", [
          ["Design", "pink"],
          ["Engineering", "blue"],
          ["Growth", "green"],
          ["Platform", "purple"],
        ]),
      ],
      samples: {
        Team: [
          "Engineering, Platform",
          "Platform",
          "Design",
          "Engineering",
          "Design, Growth",
          "Growth, Engineering",
        ],
      },
    }),
    feature("impact", "Impact", "Zap", "Expected impact of each feature.", {
      on: true,
      properties: [
        select("Impact", [
          ["High", "green"],
          ["Medium", "yellow"],
          ["Low", "gray"],
        ]),
      ],
      samples: { Impact: ["High", "High", "Low", "Medium", "Medium", "High"] },
    }),
    feature("effort", "Effort", "Gauge", "A rough size for each feature.", {
      properties: [
        select("Effort", [
          ["Small", "green"],
          ["Medium", "yellow"],
          ["Large", "red"],
        ]),
      ],
      samples: { Effort: ["Large", "Large", "Small", "Medium", "Small", "Medium"] },
    }),
    feature("requests", "Customer requests", "ThumbsUp", "How many customers asked for it.", {
      properties: [number("Requests")],
      samples: { Requests: ["38", "21", "64", "17", "9", "12"] },
    }),
    feature("spec", "Spec link", "Link", "A link to the spec or design file.", {
      properties: [url("Spec")],
      samples: {
        Spec: [
          "https://example.com/specs/offline",
          "https://example.com/specs/api",
          null,
          "https://example.com/specs/sso",
        ],
      },
    }),
  ],
};

const docs: DatabaseTemplate = {
  id: "docs",
  name: "Docs",
  description: "A team wiki: guides, policies and references with owners and review status.",
  emoji: "📚",
  tint: "brown",
  category: "docs",
  keywords: ["wiki", "knowledge base", "handbook", "documentation", "notes"],
  sources: [
    {
      key: "docs",
      title: "Docs",
      titleName: "Doc name",
      properties: [
        select("Category", [
          ["Guide", "blue"],
          ["Policy", "red"],
          ["Reference", "purple"],
          ["How-to", "green"],
          ["Onboarding", "orange"],
        ]),
        person("Owner"),
      ],
      views: [
        { name: "All Docs", layout: "table", icon: "BookOpen" },
        {
          name: "By Category",
          layout: "board",
          icon: "Shapes",
          group: { property: "Category" },
          properties: ["Owner", "Status", "Tags"],
        },
        {
          name: "Recently Edited",
          layout: "list",
          icon: "Clock",
          sorts: [{ property: "Last edited", direction: "desc" }],
          properties: ["Category", "Last edited"],
          requires: ["updated"],
        },
        {
          name: "My Docs",
          layout: "table",
          icon: "User",
          filter: me("Owner"),
          properties: ["Category", "Status", "Tags", "Last edited"],
        },
      ],
      rows: [
        {
          title: "Getting started",
          icon: "👋",
          values: { Category: "Onboarding", Owner: "@me" },
          body: [
            callout("New here? Start with this page.", "👋", "yellow"),
            h(2, "Your first week"),
            todo("Set up your accounts"),
            todo("Meet your onboarding buddy"),
            todo("Read the writing style guide"),
            h(2, "Where things live"),
            bullet([{ text: "Docs", bold: true }, " for anything you will need twice"]),
            bullet([{ text: "Tasks", bold: true }, " for work in progress"]),
          ],
        },
        {
          title: "Writing style guide",
          icon: "✍️",
          values: { Category: "Guide", Owner: "@me" },
          body: [
            h(2, "Principles"),
            numbered("Lead with the point"),
            numbered("Prefer short words and short sentences"),
            numbered("Write for someone new to the team"),
          ],
        },
        { title: "Expense policy", icon: "💳", values: { Category: "Policy" } },
        { title: "Release process", icon: "🚢", values: { Category: "How-to", Owner: "@me" } },
        { title: "Brand assets", icon: "🎨", values: { Category: "Reference" } },
        { title: "Security checklist", icon: "🔒", values: { Category: "Policy" } },
      ],
      pages: [
        {
          title: "New doc",
          icon: "📄",
          values: { Status: "Draft" },
          body: [
            callout("Summary: what this doc covers and who it is for.", "📌", "gray"),
            h(2, "Background"),
            p(""),
            h(2, "Details"),
            p(""),
            h(2, "Related"),
            bullet("Links to related docs"),
          ],
        },
      ],
    },
  ],
  features: [
    feature("status", "Status", "CircleDashed", "Draft, in review or published.", {
      on: true,
      properties: [
        status(
          ["Draft", "default", "todo"],
          ["In review", "yellow", "in_progress"],
          ["Published", "green", "complete"],
        ),
      ],
      samples: {
        Status: ["Published", "Published", "In review", "Published", "Draft", "In review"],
      },
    }),
    feature("tags", "Tags", "Tags", "Topics that cut across categories.", {
      on: true,
      properties: [
        multi("Tags", [
          ["Engineering", "blue"],
          ["Design", "pink"],
          ["People", "orange"],
          ["Finance", "green"],
          ["Security", "red"],
        ]),
      ],
      samples: {
        Tags: [
          "People",
          "Design, People",
          "Finance",
          "Engineering",
          "Design",
          "Security, Engineering",
        ],
      },
    }),
    feature("updated", "Last edited", "History", "Adds a Recently Edited view.", {
      on: true,
      properties: [editedTime("Last edited")],
    }),
    feature("summary", "Summary", "AlignLeft", "A one-line description of each doc.", {
      properties: [text("Summary")],
      samples: {
        Summary: [
          "Everything you need in your first week.",
          "How we write docs, emails and release notes.",
          "What you can expense and how to claim it.",
          "From merged to live, step by step.",
          "Logos, colours and templates.",
          "What to check before anything ships.",
        ],
      },
    }),
    feature("review", "Review date", "CalendarCheck", "When each doc should be reviewed again.", {
      properties: [
        date("Review by"),
        formula("Needs review", 'not empty(prop("Review by")) and prop("Review by") < today()'),
      ],
      samples: { "Review by": ["+60d", "+30d", "-5d", "+90d", "-12d", "+14d"] },
    }),
    feature("created-by", "Created by", "UserPen", "Who wrote each doc.", {
      properties: [createdBy("Created by")],
    }),
  ],
};

const meetings: DatabaseTemplate = {
  id: "meeting-notes",
  name: "Meetings",
  description: "One page per meeting, filed by date and type, with agenda and action items.",
  emoji: "🗓️",
  tint: "gray",
  category: "meetings",
  keywords: ["meeting notes", "agenda", "standup", "1:1", "minutes"],
  sources: [
    {
      key: "meetings",
      title: "Meetings",
      titleName: "Meeting name",
      properties: [
        date("Date"),
        select("Type", [
          ["Standup", "blue"],
          ["Planning", "purple"],
          ["1:1", "green"],
          ["Retro", "orange"],
          ["Customer call", "pink"],
        ]),
        person("Attendees"),
      ],
      views: [
        {
          name: "All Meetings",
          layout: "table",
          icon: "Star",
          sorts: [{ property: "Date", direction: "desc" }],
        },
        {
          name: "Calendar",
          layout: "calendar",
          icon: "Calendar",
          date: "Date",
          properties: ["Type"],
        },
        {
          name: "By Type",
          layout: "board",
          icon: "Shapes",
          group: { property: "Type" },
          properties: ["Date", "Attendees"],
        },
        {
          name: "My Meetings",
          layout: "table",
          icon: "User",
          filter: me("Attendees"),
          sorts: [{ property: "Date", direction: "desc" }],
          properties: ["Date", "Type", "Summary"],
        },
      ],
      rows: [
        {
          title: "Weekly team sync",
          values: { Date: "+0d 10:00", Type: "Standup", Attendees: "@me" },
          body: [
            h(2, "Agenda"),
            bullet("Wins from last week"),
            bullet("Blockers"),
            h(2, "Action items"),
            todo("Share the launch checklist"),
          ],
        },
        {
          title: "Q4 planning kickoff",
          values: { Date: "-2d 14:00", Type: "Planning", Attendees: "@me" },
        },
        { title: "Retro: September launch", values: { Date: "-6d 15:30", Type: "Retro" } },
        { title: "1:1 with Sam", values: { Date: "+3d 11:00", Type: "1:1", Attendees: "@me" } },
        {
          title: "Northwind onboarding call",
          values: { Date: "+1d 16:00", Type: "Customer call" },
        },
      ],
      pages: [
        {
          title: "Meeting notes",
          icon: "📝",
          body: [
            callout("Goal: what should be true when this meeting ends?", "🎯", "blue"),
            h(2, "Agenda"),
            bullet("Topic one"),
            bullet("Topic two"),
            h(2, "Notes"),
            p(""),
            h(2, "Decisions"),
            bullet("What was decided, and why"),
            h(2, "Action items"),
            todo("Owner: what needs to happen, by when"),
          ],
        },
      ],
    },
  ],
  features: [
    feature("summary", "Summary", "AlignLeft", "A one-line summary of each meeting.", {
      on: true,
      properties: [text("Summary")],
      samples: {
        Summary: [
          "Launch checklist is on track; design review moved to Thursday.",
          "Agreed the three bets for Q4.",
          "Ship smaller, announce earlier.",
          "Career goals and the next project.",
          "Walk through imports and permissions.",
        ],
      },
    }),
    feature("location", "Location", "MapPin", "Room or video link.", {
      on: true,
      properties: [text("Location")],
      samples: {
        Location: ["Video call", "Room 4.02", "Video call", "Café downstairs", "Video call"],
      },
    }),
    feature(
      "follow-up",
      "Follow-up",
      "CircleCheck",
      "Tick when the follow-up email has gone out.",
      {
        properties: [checkbox("Follow-up sent")],
        samples: { "Follow-up sent": ["no", "yes", "yes", "no", "no"] },
      },
    ),
    feature("recording", "Recording", "Video", "A link to the recording.", {
      properties: [url("Recording")],
      samples: { Recording: [null, "https://example.com/recordings/q4-kickoff"] },
    }),
    feature("files", "Attach file", "Paperclip", "Slides and handouts.", {
      properties: [files("Files")],
    }),
    feature("organiser", "Created by", "UserPen", "Who wrote up the notes.", {
      properties: [createdBy("Created by")],
    }),
  ],
};

const goals: DatabaseTemplate = {
  id: "goals",
  name: "Goals & OKRs",
  description: "Objectives with measurable key results that roll up into progress.",
  emoji: "🎯",
  tint: "red",
  category: "projects",
  keywords: ["okr", "objectives", "key results", "targets", "kpi"],
  sources: [
    {
      key: "objectives",
      title: "Objectives",
      emoji: "🎯",
      titleName: "Objective",
      properties: [
        statusNamed(
          "Status",
          ["Not started", "default", "todo"],
          ["On track", "green", "in_progress"],
          ["At risk", "yellow", "in_progress"],
          ["Off track", "red", "in_progress"],
          ["Achieved", "blue", "complete"],
        ),
        person("Owner"),
        select("Quarter", [
          ["Q4 2026", "blue"],
          ["Q1 2027", "green"],
        ]),
      ],
      views: [
        { name: "All Objectives", layout: "table", icon: "Target" },
        {
          name: "By Status",
          layout: "board",
          icon: "CircleArrowRight",
          group: { property: "Status" },
          properties: ["Owner", "Quarter", "Progress"],
        },
        {
          name: "My Objectives",
          layout: "table",
          icon: "User",
          filter: me("Owner"),
          properties: ["Status", "Quarter", "Progress", "Key Results"],
        },
      ],
      rows: [
        {
          title: "Make onboarding effortless",
          values: { Status: "On track", Owner: "@me", Quarter: "Q4 2026" },
        },
        { title: "Grow revenue from teams", values: { Status: "At risk", Quarter: "Q4 2026" } },
        {
          title: "Build a world-class support team",
          values: { Status: "Not started", Owner: "@me", Quarter: "Q1 2027" },
        },
      ],
    },
    {
      key: "results",
      title: "Key Results",
      emoji: "📈",
      titleName: "Key result",
      properties: [
        relation("Objective", "objectives", { limit: "single", reverse: "Key Results" }),
        number("Current"),
        number("Target"),
        formula("Progress", 'if(prop("Target") > 0, min(prop("Current") / prop("Target"), 1), 0)', {
          numberFormat: "percent",
          precision: 0,
          showAs: "bar",
          divideBy: 1,
        }),
        person("Owner"),
      ],
      views: [
        {
          name: "Key Results",
          layout: "table",
          icon: "TrendingUp",
          group: { property: "Objective" },
          properties: [
            "Objective",
            "Current",
            "Target",
            "Progress",
            "Owner",
            "Due date",
            "Confidence",
          ],
        },
      ],
      rows: [
        {
          title: "Cut time to first page under 2 minutes",
          values: {
            Objective: "Make onboarding effortless",
            Current: "3",
            Target: "5",
            Owner: "@me",
          },
        },
        {
          title: "80% of new teams invite a teammate",
          values: { Objective: "Make onboarding effortless", Current: "62", Target: "80" },
        },
        {
          title: "Close 40 team plans",
          values: { Objective: "Grow revenue from teams", Current: "14", Target: "40" },
        },
        {
          title: "Launch annual billing",
          values: { Objective: "Grow revenue from teams", Current: "0", Target: "1", Owner: "@me" },
        },
        {
          title: "Reply to every ticket within 4 hours",
          values: { Objective: "Build a world-class support team", Current: "70", Target: "100" },
        },
        {
          title: "Hire two support specialists",
          values: { Objective: "Build a world-class support team", Current: "0", Target: "2" },
        },
      ],
    },
  ],
  features: [
    feature(
      "progress",
      "Progress",
      "TrendingUp",
      "Average progress of each objective's key results.",
      {
        on: true,
        properties: [
          rollup("Progress", "Key Results", "Progress", "average", {
            numberFormat: "percent",
            precision: 0,
          }),
        ],
      },
    ),
    feature("why", "Why it matters", "Lightbulb", "The reason behind each objective.", {
      on: true,
      properties: [text("Why it matters")],
      samples: {
        "Why it matters": [
          "Teams that get value on day one stay.",
          "Team plans fund the next year of product work.",
          "Fast, kind support is our best marketing.",
        ],
      },
    }),
    feature("due", "Due date", "Calendar", "When each key result is due.", {
      on: true,
      source: "results",
      properties: [date("Due date")],
      samples: { "Due date": ["+30d", "+45d", "+60d", "+20d", "+75d", "+90d"] },
    }),
    feature("confidence", "Confidence", "Gauge", "How confident the owner is.", {
      source: "results",
      properties: [
        select("Confidence", [
          ["High", "green"],
          ["Medium", "yellow"],
          ["Low", "red"],
        ]),
      ],
      samples: { Confidence: ["Medium", "High", "Low", "High", "Medium", "Low"] },
    }),
    feature("team", "Team", "Users", "The team that owns each objective.", {
      properties: [
        select("Team", [
          ["Product", "blue"],
          ["Sales", "green"],
          ["Support", "orange"],
        ]),
      ],
      samples: { Team: ["Product", "Sales", "Support"] },
    }),
  ],
};

const events: DatabaseTemplate = {
  id: "events",
  name: "Events",
  description: "Plan meetups, workshops and launches with dates, venues and registrations.",
  emoji: "🎉",
  tint: "purple",
  category: "meetings",
  keywords: ["event planning", "meetup", "conference", "workshop", "webinar"],
  sources: [
    {
      key: "events",
      title: "Events",
      titleName: "Event",
      properties: [
        date("Date"),
        select("Type", [
          ["Workshop", "blue"],
          ["Meetup", "green"],
          ["Webinar", "purple"],
          ["Conference", "orange"],
          ["Social", "pink"],
        ]),
        status(
          ["Idea", "default", "todo"],
          ["Planning", "yellow", "in_progress"],
          ["Confirmed", "blue", "in_progress"],
          ["Done", "green", "complete"],
          ["Cancelled", "red", "complete"],
        ),
      ],
      views: [
        {
          name: "Upcoming",
          layout: "table",
          icon: "CalendarClock",
          filter: where({ property: "Date", operator: "is_on_or_after", value: { kind: "today" } }),
          sorts: [{ property: "Date", direction: "asc" }],
        },
        {
          name: "Calendar",
          layout: "calendar",
          icon: "Calendar",
          date: "Date",
          properties: ["Type", "Location"],
        },
        {
          name: "By Status",
          layout: "board",
          icon: "CircleArrowRight",
          group: { property: "Status" },
          properties: ["Date", "Type", "Owner"],
        },
        {
          name: "Past Events",
          layout: "table",
          icon: "History",
          filter: where({ property: "Date", operator: "is_before", value: { kind: "today" } }),
          sorts: [{ property: "Date", direction: "desc" }],
        },
      ],
      rows: [
        {
          title: "Design systems meetup",
          values: { Date: "+6d 18:30", Type: "Meetup", Status: "Confirmed" },
        },
        {
          title: "Customer workshop: automations",
          values: { Date: "+13d 14:00", Type: "Workshop", Status: "Planning" },
        },
        {
          title: "Product launch webinar",
          values: { Date: "+21d 17:00", Type: "Webinar", Status: "Planning" },
        },
        {
          title: "Team summer party",
          values: { Date: "-40d 19:00", Type: "Social", Status: "Done" },
        },
        {
          title: "SaaS Summit booth",
          values: { Date: "+45d -> +46d", Type: "Conference", Status: "Idea" },
        },
        { title: "Hack day", values: { Date: "-9d 09:30", Type: "Workshop", Status: "Done" } },
      ],
      pages: [
        {
          title: "Event plan",
          icon: "🎉",
          values: { Status: "Idea" },
          body: [
            callout("Who is this for, and what should they leave with?", "🎯", "purple"),
            h(2, "Run of show"),
            bullet("Doors"),
            bullet("Welcome"),
            bullet("Main session"),
            h(2, "Checklist"),
            todo("Book the venue"),
            todo("Send invites"),
            todo("Order food and drinks"),
            todo("Share slides and photos afterwards"),
          ],
        },
      ],
    },
  ],
  features: [
    feature("location", "Location", "MapPin", "Venue or video link.", {
      on: true,
      properties: [text("Location")],
      samples: {
        Location: [
          "Studio 3, Shoreditch",
          "Video call",
          "Video call",
          "Rooftop bar",
          "ExCeL London",
          "Office",
        ],
      },
    }),
    feature("owner", "Owner", "User", "Who is running each event.", {
      on: true,
      properties: [person("Owner")],
      samples: { Owner: ["@me", null, "@me", null, "@me", "@me"] },
    }),
    feature("registrations", "Registrations", "Ticket", "Capacity, sign-ups and spots left.", {
      on: true,
      properties: [
        number("Capacity"),
        number("Registered"),
        formula("Spots left", 'max(prop("Capacity") - prop("Registered"), 0)'),
      ],
      samples: {
        Capacity: ["80", "30", "500", "60", "0", "40"],
        Registered: ["64", "12", "212", "58", "0", "36"],
      },
    }),
    feature("budget", "Budget", "Wallet", "What each event may spend.", {
      properties: [money("Budget")],
      samples: { Budget: ["600", "150", "0", "1800", "4500", "300"] },
    }),
    feature("page", "Event page", "Link", "The public sign-up page.", {
      properties: [url("Event page")],
      samples: {
        "Event page": [
          "https://example.com/events/design-systems",
          "https://example.com/events/automations",
          "https://example.com/events/launch",
        ],
      },
    }),
    feature("speakers", "Speakers", "Mic", "Who is presenting.", {
      properties: [text("Speakers")],
      samples: {
        Speakers: [
          "Ana Ruiz, Tom Okafor",
          "Customer success team",
          "Product team",
          null,
          null,
          null,
        ],
      },
    }),
  ],
};

const bugs: DatabaseTemplate = {
  id: "bug-tracker",
  name: "Bug Tracker",
  description: "Report, triage and fix bugs with severity, owners and a status board.",
  emoji: "🐞",
  tint: "red",
  category: "engineering",
  keywords: ["issues", "defects", "qa", "triage", "engineering"],
  sources: [
    {
      key: "bugs",
      title: "Bugs",
      titleName: "Bug",
      properties: [
        status(
          ["Reported", "default", "todo"],
          ["Triaged", "yellow", "todo"],
          ["In progress", "blue", "in_progress"],
          ["Fixed", "green", "complete"],
          ["Won't fix", "gray", "complete"],
        ),
        select("Severity", [
          ["Critical", "red"],
          ["Major", "orange"],
          ["Minor", "yellow"],
          ["Cosmetic", "gray"],
        ]),
        person("Assignee"),
      ],
      views: [
        {
          name: "By Status",
          layout: "board",
          icon: "CircleArrowRight",
          group: { property: "Status" },
          properties: ["ID", "Severity", "Assignee", "Environment"],
        },
        { name: "All Bugs", layout: "table", icon: "Bug" },
        {
          name: "My Bugs",
          layout: "table",
          icon: "User",
          filter: where({ property: "Assignee", operator: "contains", value: "@me" }, notDone()),
          properties: ["ID", "Status", "Severity", "Priority", "Environment"],
        },
        {
          name: "Critical",
          layout: "table",
          icon: "Flame",
          filter: where({ property: "Severity", operator: "is", value: "Critical" }, notDone()),
        },
      ],
      rows: [
        {
          title: "Login fails after session expires",
          values: { Status: "Triaged", Severity: "Major", Assignee: "@me" },
        },
        { title: "Export to CSV drops emoji", values: { Status: "Reported", Severity: "Minor" } },
        {
          title: "Payments page crashes on Safari 17",
          values: { Status: "In progress", Severity: "Critical", Assignee: "@me" },
        },
        {
          title: "Tooltip clipped on small screens",
          values: { Status: "Reported", Severity: "Cosmetic" },
        },
        {
          title: "Search ignores accented characters",
          values: { Status: "Fixed", Severity: "Major", Assignee: "@me" },
        },
        {
          title: "Webhook retries never stop",
          values: { Status: "Triaged", Severity: "Critical" },
        },
      ],
      pages: [
        {
          title: "Bug report",
          icon: "🐞",
          values: { Status: "Reported" },
          body: [
            h(3, "What happened"),
            p(""),
            h(3, "Steps to reproduce"),
            numbered("Go to…"),
            numbered("Click…"),
            numbered("See the error"),
            h(3, "What you expected"),
            p(""),
            h(3, "Environment"),
            bullet("Browser, OS and app version"),
          ],
        },
      ],
    },
  ],
  features: [
    feature("id", "Bug ID", "Hash", "A unique BUG-123 style number.", {
      on: true,
      properties: [uniqueId("ID", "BUG")],
    }),
    feature("priority", "Priority", "Flag", "P0 to P3, separate from severity.", {
      on: true,
      properties: [
        select("Priority", [
          ["P0", "red"],
          ["P1", "orange"],
          ["P2", "yellow"],
          ["P3", "gray"],
        ]),
      ],
      samples: { Priority: ["P1", "P3", "P0", "P3", "P2", "P1"] },
    }),
    feature("environment", "Environment", "MonitorSmartphone", "Where the bug shows up.", {
      on: true,
      properties: [
        multi("Environment", [
          ["Web", "blue"],
          ["iOS", "gray"],
          ["Android", "green"],
          ["API", "purple"],
        ]),
      ],
      samples: { Environment: ["Web", "Web", "Web", "iOS, Android", "Web, API", "API"] },
    }),
    feature("steps", "Steps to reproduce", "ListChecks", "How to make it happen again.", {
      properties: [text("Steps to reproduce")],
      samples: {
        "Steps to reproduce": [
          "Sign in, wait 30 minutes, refresh.",
          "Export a table with 🎉 in a title.",
          "Open Billing in Safari 17 and click Pay.",
          "Hover the share icon on a 375px screen.",
          "Search for “café”.",
          "Point a webhook at a URL that returns 500.",
        ],
      },
    }),
    feature("reported-by", "Reported by", "UserPen", "Who filed the bug.", {
      properties: [createdBy("Reported by")],
    }),
    feature("version", "Version", "Tag", "The release the bug was found in.", {
      properties: [text("Version")],
      samples: { Version: ["2.4.1", "2.4.0", "2.4.1", "2.3.9", "2.4.0", "2.4.1"] },
    }),
    feature("screenshots", "Attach file", "Paperclip", "Screenshots and logs.", {
      properties: [files("Screenshots")],
    }),
  ],
};

export const WORK_TEMPLATES: DatabaseTemplate[] = [
  tasks,
  projects,
  roadmap,
  docs,
  meetings,
  goals,
  events,
  bugs,
];
