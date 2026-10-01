import type { TemplateProperty, TemplateRow } from "./types";

export type DatabaseLayout =
  | "table"
  | "board"
  | "gallery"
  | "list"
  | "calendar"
  | "timeline"
  | "chart"
  | "map"
  | "feed"
  | "form";

export type DatabaseTemplateView = { name: string; layout: DatabaseLayout };

export type DatabaseTemplateSource = {
  key: string;
  title: string;
  emoji?: string;
  views: [DatabaseTemplateView, ...DatabaseTemplateView[]];
  properties: TemplateProperty[];
  rows?: TemplateRow[];
};

export type DatabaseTemplateTint =
  | "gray"
  | "brown"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink"
  | "red";

export type DatabaseTemplate = {
  id: string;
  name: string;
  description: string;
  emoji: string;
  tint: DatabaseTemplateTint;
  sources: [DatabaseTemplateSource, ...DatabaseTemplateSource[]];
};

export const RELATION_TO = "relationTo";

const status = (...names: [string, string, "todo" | "in_progress" | "complete"][]) => ({
  name: "Status",
  type: "status" as const,
  options: names.map(([name, color, group]) => ({ name, color, group })),
});

const choice = (name: string, type: "select" | "multi_select", options: [string, string][]) => ({
  name,
  type,
  options: options.map(([option, color]) => ({ name: option, color })),
});

const relation = (name: string, target: string, limit: "single" | "multiple" = "multiple") => ({
  name,
  type: "relation" as const,
  config: { [RELATION_TO]: target, twoWay: true, limit },
});

const money = (name: string) => ({
  name,
  type: "number" as const,
  config: { format: "currency_gbp" },
});

export const DATABASE_TEMPLATES: DatabaseTemplate[] = [
  {
    id: "tasks",
    name: "Tasks",
    description: "Track work by status, owner and due date.",
    emoji: "✅",
    tint: "green",
    sources: [
      {
        key: "tasks",
        title: "Tasks",
        views: [
          { name: "All tasks", layout: "table" },
          { name: "Board", layout: "board" },
          { name: "Calendar", layout: "calendar" },
        ],
        properties: [
          status(
            ["Not started", "gray", "todo"],
            ["In progress", "blue", "in_progress"],
            ["Done", "green", "complete"],
          ),
          { name: "Assignee", type: "person" },
          { name: "Due", type: "date" },
          choice("Priority", "select", [
            ["High", "red"],
            ["Medium", "yellow"],
            ["Low", "gray"],
          ]),
        ],
        rows: [
          { title: "Plan the week", values: { Status: "Done", Due: "-1d", Priority: "Medium" } },
          {
            title: "Draft the proposal",
            values: { Status: "In progress", Due: "+2d", Priority: "High" },
          },
          {
            title: "Book the review",
            values: { Status: "Not started", Due: "+5d", Priority: "Low" },
          },
        ],
      },
    ],
  },
  {
    id: "projects",
    name: "Projects",
    description: "Plan projects on a timeline and follow them to done.",
    emoji: "🚀",
    tint: "blue",
    sources: [
      {
        key: "projects",
        title: "Projects",
        views: [
          { name: "Timeline", layout: "timeline" },
          { name: "All projects", layout: "table" },
          { name: "By status", layout: "board" },
        ],
        properties: [
          status(
            ["Planning", "gray", "todo"],
            ["In progress", "blue", "in_progress"],
            ["Paused", "yellow", "in_progress"],
            ["Done", "green", "complete"],
          ),
          { name: "Owner", type: "person" },
          { name: "Dates", type: "date" },
          choice("Priority", "select", [
            ["P1", "red"],
            ["P2", "orange"],
            ["P3", "gray"],
          ]),
        ],
        rows: [
          {
            title: "Website refresh",
            values: { Status: "In progress", Dates: "-7d -> +14d", Priority: "P1" },
          },
          {
            title: "Customer survey",
            values: { Status: "Planning", Dates: "+7d -> +21d", Priority: "P2" },
          },
        ],
      },
    ],
  },
  {
    id: "crm",
    name: "CRM",
    description: "Companies, contacts and deals as three linked data sources.",
    emoji: "🤝",
    tint: "purple",
    sources: [
      {
        key: "companies",
        title: "Companies",
        emoji: "🏢",
        views: [{ name: "Companies", layout: "table" }],
        properties: [
          choice("Industry", "select", [
            ["Software", "blue"],
            ["Retail", "orange"],
            ["Finance", "green"],
            ["Healthcare", "pink"],
          ]),
          { name: "Website", type: "url" },
          choice("Size", "select", [
            ["1–10", "gray"],
            ["11–50", "brown"],
            ["51–200", "yellow"],
            ["200+", "purple"],
          ]),
          { name: "Account owner", type: "person" },
        ],
        rows: [
          { title: "Northwind", values: { Industry: "Retail", Size: "51–200" } },
          { title: "Contoso", values: { Industry: "Software", Size: "200+" } },
        ],
      },
      {
        key: "contacts",
        title: "Contacts",
        emoji: "👤",
        views: [{ name: "Contacts", layout: "table" }],
        properties: [
          relation("Company", "companies", "single"),
          { name: "Role", type: "text" },
          { name: "Email", type: "email" },
          { name: "Phone", type: "phone" },
        ],
        rows: [
          { title: "Ada Lovelace", values: { Company: "Contoso", Role: "Head of Platform" } },
          { title: "Grace Hopper", values: { Company: "Northwind", Role: "Operations" } },
        ],
      },
      {
        key: "deals",
        title: "Deals",
        emoji: "💼",
        views: [
          { name: "Pipeline", layout: "board" },
          { name: "All deals", layout: "table" },
        ],
        properties: [
          {
            name: "Stage",
            type: "status",
            options: [
              { name: "Lead", color: "gray", group: "todo" },
              { name: "Proposal", color: "blue", group: "in_progress" },
              { name: "Negotiation", color: "orange", group: "in_progress" },
              { name: "Won", color: "green", group: "complete" },
              { name: "Lost", color: "red", group: "complete" },
            ],
          },
          relation("Company", "companies", "single"),
          money("Value"),
          { name: "Close date", type: "date" },
          { name: "Owner", type: "person" },
        ],
        rows: [
          {
            title: "Contoso renewal",
            values: {
              Stage: "Negotiation",
              Company: "Contoso",
              Value: "24000",
              "Close date": "+14d",
            },
          },
          {
            title: "Northwind pilot",
            values: {
              Stage: "Proposal",
              Company: "Northwind",
              Value: "6000",
              "Close date": "+30d",
            },
          },
        ],
      },
    ],
  },
  {
    id: "content-calendar",
    name: "Content calendar",
    description: "Schedule posts across channels and track them to published.",
    emoji: "🗓️",
    tint: "orange",
    sources: [
      {
        key: "content",
        title: "Content",
        views: [
          { name: "Calendar", layout: "calendar" },
          { name: "Board", layout: "board" },
          { name: "All content", layout: "table" },
        ],
        properties: [
          status(
            ["Idea", "gray", "todo"],
            ["Drafting", "yellow", "in_progress"],
            ["Scheduled", "blue", "in_progress"],
            ["Published", "green", "complete"],
          ),
          { name: "Publish date", type: "date" },
          choice("Channel", "multi_select", [
            ["Blog", "blue"],
            ["Newsletter", "purple"],
            ["Social", "pink"],
            ["Video", "red"],
          ]),
          { name: "Owner", type: "person" },
        ],
        rows: [
          {
            title: "Launch announcement",
            values: { Status: "Scheduled", "Publish date": "+3d", Channel: "Blog" },
          },
          { title: "Monthly roundup", values: { Status: "Drafting", "Publish date": "+10d" } },
        ],
      },
    ],
  },
  {
    id: "bug-tracker",
    name: "Bug tracker",
    description: "Report, triage and fix bugs on a board.",
    emoji: "🐞",
    tint: "red",
    sources: [
      {
        key: "bugs",
        title: "Bugs",
        views: [
          { name: "Board", layout: "board" },
          { name: "All bugs", layout: "table" },
        ],
        properties: [
          status(
            ["Reported", "gray", "todo"],
            ["Triaged", "yellow", "todo"],
            ["In progress", "blue", "in_progress"],
            ["Fixed", "green", "complete"],
          ),
          choice("Severity", "select", [
            ["Critical", "red"],
            ["Major", "orange"],
            ["Minor", "yellow"],
            ["Cosmetic", "gray"],
          ]),
          { name: "Assignee", type: "person" },
          { name: "Reported", type: "created_time" },
        ],
        rows: [
          {
            title: "Login fails on expired session",
            values: { Status: "Triaged", Severity: "Major" },
          },
          {
            title: "Tooltip clipped on mobile",
            values: { Status: "Reported", Severity: "Cosmetic" },
          },
        ],
      },
    ],
  },
  {
    id: "reading-list",
    name: "Reading list",
    description: "Books, articles and podcasts to get through.",
    emoji: "📚",
    tint: "brown",
    sources: [
      {
        key: "reading",
        title: "Reading list",
        views: [
          { name: "Gallery", layout: "gallery" },
          { name: "All items", layout: "table" },
        ],
        properties: [
          choice("Type", "select", [
            ["Book", "brown"],
            ["Article", "blue"],
            ["Podcast", "purple"],
          ]),
          { name: "Author", type: "text" },
          status(
            ["To read", "gray", "todo"],
            ["Reading", "blue", "in_progress"],
            ["Finished", "green", "complete"],
          ),
          choice("Rating", "select", [
            ["★★★★★", "yellow"],
            ["★★★★", "yellow"],
            ["★★★", "gray"],
          ]),
        ],
        rows: [
          { title: "The Design of Everyday Things", values: { Type: "Book", Status: "Reading" } },
          { title: "Shape Up", values: { Type: "Book", Status: "To read" } },
        ],
      },
    ],
  },
  {
    id: "meeting-notes",
    name: "Meeting notes",
    description: "One page per meeting, filed by date and type.",
    emoji: "📝",
    tint: "gray",
    sources: [
      {
        key: "meetings",
        title: "Meetings",
        views: [
          { name: "All meetings", layout: "table" },
          { name: "Calendar", layout: "calendar" },
        ],
        properties: [
          { name: "Date", type: "date" },
          choice("Type", "select", [
            ["Stand-up", "blue"],
            ["Planning", "purple"],
            ["1:1", "green"],
            ["Retro", "orange"],
          ]),
          { name: "Attendees", type: "person" },
        ],
        rows: [
          { title: "Weekly planning", values: { Date: "+0d", Type: "Planning" } },
          { title: "Team retro", values: { Date: "-3d", Type: "Retro" } },
        ],
      },
    ],
  },
  {
    id: "expenses",
    name: "Expenses",
    description: "Log spending by category and see where it goes.",
    emoji: "💸",
    tint: "green",
    sources: [
      {
        key: "expenses",
        title: "Expenses",
        views: [
          { name: "All expenses", layout: "table" },
          { name: "By category", layout: "chart" },
        ],
        properties: [
          money("Amount"),
          choice("Category", "select", [
            ["Travel", "blue"],
            ["Software", "purple"],
            ["Office", "brown"],
            ["Meals", "orange"],
          ]),
          { name: "Date", type: "date" },
          { name: "Paid by", type: "person" },
          { name: "Receipt", type: "files" },
        ],
        rows: [
          {
            title: "Train to client site",
            values: { Amount: "84", Category: "Travel", Date: "-4d" },
          },
          {
            title: "Design tool seat",
            values: { Amount: "12", Category: "Software", Date: "-2d" },
          },
          { title: "Team lunch", values: { Amount: "96", Category: "Meals", Date: "-1d" } },
        ],
      },
    ],
  },
  {
    id: "habit-tracker",
    name: "Habit tracker",
    description: "Tick off daily habits and spot streaks on a calendar.",
    emoji: "🌱",
    tint: "yellow",
    sources: [
      {
        key: "days",
        title: "Days",
        views: [
          { name: "Log", layout: "table" },
          { name: "Calendar", layout: "calendar" },
        ],
        properties: [
          { name: "Date", type: "date" },
          { name: "Exercise", type: "checkbox" },
          { name: "Read", type: "checkbox" },
          { name: "Eight hours sleep", type: "checkbox" },
        ],
        rows: [
          { title: "Yesterday", values: { Date: "-1d", Exercise: "yes", Read: "yes" } },
          { title: "Today", values: { Date: "+0d", Read: "yes" } },
        ],
      },
    ],
  },
  {
    id: "roadmap",
    name: "Product roadmap",
    description: "Features by quarter and team, on a timeline.",
    emoji: "🗺️",
    tint: "pink",
    sources: [
      {
        key: "features",
        title: "Features",
        views: [
          { name: "Timeline", layout: "timeline" },
          { name: "By status", layout: "board" },
        ],
        properties: [
          status(
            ["Exploring", "gray", "todo"],
            ["Building", "blue", "in_progress"],
            ["Shipped", "green", "complete"],
          ),
          choice("Quarter", "select", [
            ["Q1", "blue"],
            ["Q2", "green"],
            ["Q3", "orange"],
            ["Q4", "purple"],
          ]),
          choice("Team", "multi_select", [
            ["Design", "pink"],
            ["Engineering", "blue"],
            ["Marketing", "orange"],
          ]),
          { name: "Dates", type: "date" },
        ],
        rows: [
          { title: "Offline mode", values: { Status: "Building", Dates: "-10d -> +20d" } },
          { title: "Public API", values: { Status: "Exploring", Dates: "+30d -> +75d" } },
        ],
      },
    ],
  },
  {
    id: "hiring",
    name: "Hiring pipeline",
    description: "Open roles and candidates as two linked data sources.",
    emoji: "🧑‍💼",
    tint: "blue",
    sources: [
      {
        key: "candidates",
        title: "Candidates",
        emoji: "🙋",
        views: [
          { name: "Pipeline", layout: "board" },
          { name: "All candidates", layout: "table" },
        ],
        properties: [
          {
            name: "Stage",
            type: "status",
            options: [
              { name: "Applied", color: "gray", group: "todo" },
              { name: "Screen", color: "yellow", group: "in_progress" },
              { name: "Interview", color: "blue", group: "in_progress" },
              { name: "Offer", color: "purple", group: "in_progress" },
              { name: "Hired", color: "green", group: "complete" },
            ],
          },
          { name: "Email", type: "email" },
          { name: "Interviewer", type: "person" },
          { name: "CV", type: "files" },
        ],
        rows: [
          { title: "Sam Rivera", values: { Stage: "Interview" } },
          { title: "Priya Shah", values: { Stage: "Screen" } },
        ],
      },
      {
        key: "roles",
        title: "Roles",
        emoji: "📌",
        views: [{ name: "Roles", layout: "table" }],
        properties: [
          choice("Team", "select", [
            ["Engineering", "blue"],
            ["Design", "pink"],
            ["Sales", "green"],
          ]),
          choice("Status", "select", [
            ["Open", "green"],
            ["On hold", "yellow"],
            ["Filled", "gray"],
          ]),
          { name: "Hiring manager", type: "person" },
          relation("Candidates", "candidates"),
        ],
        rows: [
          {
            title: "Senior engineer",
            values: { Team: "Engineering", Status: "Open", Candidates: "Sam Rivera, Priya Shah" },
          },
        ],
      },
    ],
  },
  {
    id: "inventory",
    name: "Inventory",
    description: "Products and suppliers, linked so stock and sourcing sit together.",
    emoji: "📦",
    tint: "yellow",
    sources: [
      {
        key: "products",
        title: "Products",
        emoji: "🏷️",
        views: [
          { name: "Products", layout: "table" },
          { name: "Gallery", layout: "gallery" },
        ],
        properties: [
          { name: "SKU", type: "text" },
          { name: "In stock", type: "number" },
          choice("Category", "select", [
            ["Hardware", "gray"],
            ["Packaging", "brown"],
            ["Accessories", "blue"],
          ]),
          relation("Supplier", "suppliers", "single"),
          money("Unit cost"),
        ],
        rows: [
          {
            title: "Cable kit",
            values: {
              SKU: "CK-01",
              "In stock": "120",
              Category: "Accessories",
              Supplier: "Acme Supply",
            },
          },
          {
            title: "Shipping box",
            values: {
              SKU: "SB-12",
              "In stock": "40",
              Category: "Packaging",
              Supplier: "Globex Parts",
            },
          },
        ],
      },
      {
        key: "suppliers",
        title: "Suppliers",
        emoji: "🚚",
        views: [{ name: "Suppliers", layout: "table" }],
        properties: [
          { name: "Contact", type: "email" },
          { name: "Phone", type: "phone" },
          { name: "Website", type: "url" },
        ],
        rows: [{ title: "Acme Supply" }, { title: "Globex Parts" }],
      },
    ],
  },
];

export const databaseTemplate = (id: string): DatabaseTemplate | undefined =>
  DATABASE_TEMPLATES.find((t) => t.id === id);
