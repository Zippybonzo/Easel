import { bullet, callout, h, numbered, p, todo } from "../build";
import {
  url,
  type DatabaseTemplate,
  checkbox,
  date,
  email,
  feature,
  files,
  formula,
  me,
  money,
  multi,
  notDone,
  number,
  percent,
  person,
  phone,
  relation,
  select,
  status,
  statusNamed,
  text,
  where,
} from "../database-kit";

const crm: DatabaseTemplate = {
  id: "crm",
  name: "CRM",
  description: "Deals, companies and contacts as three linked data sources with a pipeline board.",
  emoji: "🤝",
  tint: "purple",
  category: "marketing",
  keywords: ["sales", "pipeline", "customers", "leads", "accounts", "contacts"],
  sources: [
    {
      key: "deals",
      title: "Deals",
      emoji: "💼",
      titleName: "Deal",
      properties: [
        statusNamed(
          "Stage",
          ["Lead", "default", "todo"],
          ["Qualified", "purple", "in_progress"],
          ["Proposal", "blue", "in_progress"],
          ["Negotiation", "orange", "in_progress"],
          ["Won", "green", "complete"],
          ["Lost", "red", "complete"],
        ),
        relation("Company", "companies", { limit: "single", reverse: "Deals" }),
        money("Value"),
        date("Close date"),
        person("Owner"),
      ],
      views: [
        {
          name: "Pipeline",
          layout: "board",
          icon: "SquareKanban",
          group: { property: "Stage" },
          properties: ["Company", "Value", "Close date", "Owner"],
          options: { colorColumns: true },
        },
        {
          name: "All Deals",
          layout: "table",
          icon: "Star",
          aggregations: { Value: "sum", "Weighted value": "sum" },
        },
        {
          name: "My Deals",
          layout: "table",
          icon: "User",
          filter: where(
            { property: "Owner", operator: "contains", value: "@me" },
            notDone("Stage"),
          ),
          sorts: [{ property: "Close date", direction: "asc" }],
          properties: ["Stage", "Company", "Value", "Close date", "Next step"],
        },
        {
          name: "Closing Soon",
          layout: "table",
          icon: "AlarmClock",
          filter: where(
            { property: "Close date", operator: "is_within", value: { kind: "next_month" } },
            notDone("Stage"),
          ),
          sorts: [{ property: "Close date", direction: "asc" }],
        },
      ],
      rows: [
        {
          title: "Contoso renewal",
          values: {
            Stage: "Negotiation",
            Company: "Contoso",
            Value: "24000",
            "Close date": "+12d",
            Owner: "@me",
          },
        },
        {
          title: "Northwind pilot",
          values: {
            Stage: "Proposal",
            Company: "Northwind Traders",
            Value: "6000",
            "Close date": "+26d",
            Owner: "@me",
          },
        },
        {
          title: "Fabrikam expansion",
          values: { Stage: "Qualified", Company: "Fabrikam", Value: "18000", "Close date": "+45d" },
        },
        {
          title: "Tailspin onboarding",
          values: {
            Stage: "Won",
            Company: "Tailspin Toys",
            Value: "9500",
            "Close date": "-6d",
            Owner: "@me",
          },
        },
        {
          title: "Litware trial",
          values: { Stage: "Lead", Company: "Litware", Value: "3000", "Close date": "+60d" },
        },
        {
          title: "Contoso analytics add-on",
          values: { Stage: "Lost", Company: "Contoso", Value: "4000", "Close date": "-20d" },
        },
      ],
      pages: [
        {
          title: "Deal notes",
          icon: "💼",
          values: { Stage: "Lead" },
          body: [
            h(3, "Who we are talking to"),
            bullet("Decision maker"),
            bullet("Champion"),
            h(3, "What they need"),
            p(""),
            h(3, "Next steps"),
            todo("Send the proposal"),
            todo("Book a call with their security team"),
          ],
        },
      ],
    },
    {
      key: "companies",
      title: "Companies",
      emoji: "🏢",
      titleName: "Company",
      properties: [
        select("Industry", [
          ["Software", "blue"],
          ["Retail", "orange"],
          ["Manufacturing", "brown"],
          ["Travel", "green"],
          ["Media", "pink"],
        ]),
        url("Website"),
        select("Size", [
          ["1–10", "gray"],
          ["11–50", "brown"],
          ["51–200", "yellow"],
          ["200+", "purple"],
        ]),
        person("Account owner"),
      ],
      views: [{ name: "Companies", layout: "table", icon: "Building2" }],
      rows: [
        {
          title: "Contoso",
          values: {
            Industry: "Software",
            Website: "https://contoso.example.com",
            Size: "200+",
            "Account owner": "@me",
          },
        },
        {
          title: "Northwind Traders",
          values: {
            Industry: "Retail",
            Website: "https://northwind.example.com",
            Size: "51–200",
            "Account owner": "@me",
          },
        },
        {
          title: "Fabrikam",
          values: {
            Industry: "Manufacturing",
            Website: "https://fabrikam.example.com",
            Size: "200+",
          },
        },
        {
          title: "Tailspin Toys",
          values: { Industry: "Retail", Website: "https://tailspin.example.com", Size: "11–50" },
        },
        {
          title: "Litware",
          values: { Industry: "Media", Website: "https://litware.example.com", Size: "1–10" },
        },
      ],
    },
    {
      key: "contacts",
      title: "Contacts",
      emoji: "👤",
      titleName: "Name",
      properties: [
        relation("Company", "companies", { limit: "single", reverse: "Contacts" }),
        text("Role"),
        email("Email"),
        phone("Phone"),
      ],
      views: [{ name: "Contacts", layout: "table", icon: "Contact" }],
      rows: [
        {
          title: "Maya Patel",
          values: {
            Company: "Contoso",
            Role: "Head of Platform",
            Email: "maya@contoso.example.com",
            Phone: "+44 20 7946 0012",
          },
        },
        {
          title: "Jonas Berg",
          values: {
            Company: "Northwind Traders",
            Role: "Operations Director",
            Email: "jonas@northwind.example.com",
          },
        },
        {
          title: "Lena Ortiz",
          values: {
            Company: "Fabrikam",
            Role: "VP Engineering",
            Email: "lena@fabrikam.example.com",
            Phone: "+1 415 555 0147",
          },
        },
        {
          title: "Tom Okafor",
          values: { Company: "Tailspin Toys", Role: "Founder", Email: "tom@tailspin.example.com" },
        },
      ],
    },
  ],
  features: [
    feature("lead-source", "Lead source", "Megaphone", "Where each deal came from.", {
      on: true,
      properties: [
        select("Lead source", [
          ["Referral", "green"],
          ["Website", "blue"],
          ["Event", "purple"],
          ["Outbound", "orange"],
        ]),
      ],
      samples: {
        "Lead source": ["Referral", "Website", "Outbound", "Event", "Website", "Referral"],
      },
    }),
    feature("forecast", "Forecast", "TrendingUp", "Win probability and a weighted value.", {
      on: true,
      properties: [
        percent("Probability"),
        formula("Weighted value", 'prop("Value") * prop("Probability")', {
          numberFormat: "currency_gbp",
        }),
      ],
      samples: { Probability: ["70%", "50%", "30%", "100%", "10%", "0%"] },
    }),
    feature("next-step", "Next step", "ListChecks", "What happens next on each deal.", {
      properties: [text("Next step")],
      samples: {
        "Next step": [
          "Send revised order form",
          "Security review on Thursday",
          "Demo for the wider team",
          "Kick-off call booked",
          "Follow up after the trial",
        ],
      },
    }),
    feature(
      "last-contacted",
      "Last contacted",
      "CalendarCheck",
      "When you last spoke to each contact.",
      {
        on: true,
        source: "contacts",
        properties: [date("Last contacted")],
        samples: { "Last contacted": ["-2d", "-9d", "-1d", "-21d"] },
      },
    ),
    feature("linkedin", "LinkedIn", "Linkedin", "Profile links for contacts.", {
      source: "contacts",
      properties: [url("LinkedIn")],
      samples: {
        LinkedIn: [
          "https://www.linkedin.com/in/example-maya",
          null,
          "https://www.linkedin.com/in/example-lena",
        ],
      },
    }),
    feature("location", "Location", "MapPin", "Where each company is based.", {
      source: "companies",
      properties: [text("Location")],
      samples: { Location: ["Seattle", "London", "Berlin", "Manchester", "Dublin"] },
    }),
  ],
};

const content: DatabaseTemplate = {
  id: "content-calendar",
  name: "Content Calendar",
  description: "Plan posts across channels on a calendar and track them from idea to published.",
  emoji: "📣",
  tint: "orange",
  category: "marketing",
  keywords: ["editorial", "social media", "blog", "marketing", "newsletter"],
  sources: [
    {
      key: "content",
      title: "Content Calendar",
      titleName: "Title",
      properties: [
        status(
          ["Idea", "default", "todo"],
          ["Drafting", "yellow", "in_progress"],
          ["In review", "purple", "in_progress"],
          ["Scheduled", "blue", "in_progress"],
          ["Published", "green", "complete"],
        ),
        date("Publish date"),
        multi("Channel", [
          ["Blog", "blue"],
          ["Newsletter", "purple"],
          ["LinkedIn", "gray"],
          ["Instagram", "pink"],
          ["YouTube", "red"],
        ]),
        person("Owner"),
      ],
      views: [
        {
          name: "Calendar",
          layout: "calendar",
          icon: "Calendar",
          date: "Publish date",
          properties: ["Status", "Channel"],
        },
        {
          name: "Pipeline",
          layout: "board",
          icon: "CircleArrowRight",
          group: { property: "Status" },
          properties: ["Publish date", "Channel", "Owner"],
        },
        {
          name: "By Channel",
          layout: "board",
          icon: "Megaphone",
          group: { property: "Channel" },
          properties: ["Status", "Publish date"],
        },
        {
          name: "My Content",
          layout: "table",
          icon: "User",
          filter: me("Owner"),
          sorts: [{ property: "Publish date", direction: "asc" }],
        },
      ],
      rows: [
        {
          title: "Autumn launch announcement",
          values: {
            Status: "Scheduled",
            "Publish date": "+3d",
            Channel: "Blog, Newsletter",
            Owner: "@me",
          },
        },
        {
          title: "Behind the scenes: design sprint",
          values: { Status: "Drafting", "Publish date": "+8d", Channel: "Instagram" },
        },
        {
          title: "Customer story: Northwind",
          values: {
            Status: "In review",
            "Publish date": "+5d",
            Channel: "Blog, LinkedIn",
            Owner: "@me",
          },
        },
        {
          title: "Monthly roundup",
          values: { Status: "Idea", "Publish date": "+16d", Channel: "Newsletter" },
        },
        {
          title: "Five tips for faster docs",
          values: { Status: "Published", "Publish date": "-4d", Channel: "LinkedIn", Owner: "@me" },
        },
        {
          title: "Product tour video",
          values: { Status: "Drafting", "Publish date": "+12d", Channel: "YouTube" },
        },
      ],
      pages: [
        {
          title: "Content brief",
          icon: "📝",
          values: { Status: "Idea" },
          body: [
            h(3, "Goal"),
            p("What should a reader do or feel afterwards?"),
            h(3, "Audience"),
            p(""),
            h(3, "Key message"),
            p(""),
            h(3, "Outline"),
            numbered("Hook"),
            numbered("Main point"),
            numbered("Call to action"),
            h(3, "Distribution"),
            todo("Schedule the post"),
            todo("Share in the newsletter"),
          ],
        },
      ],
    },
  ],
  features: [
    feature("type", "Content type", "Shapes", "Article, video, social post and more.", {
      on: true,
      properties: [
        select("Content type", [
          ["Article", "blue"],
          ["Video", "red"],
          ["Social post", "pink"],
          ["Email", "purple"],
        ]),
      ],
      samples: {
        "Content type": ["Article", "Social post", "Article", "Email", "Social post", "Video"],
      },
    }),
    feature("brief", "Brief", "AlignLeft", "A one-line brief for each piece.", {
      on: true,
      properties: [text("Brief")],
      samples: {
        Brief: [
          "What is new and why it matters, with a short demo.",
          "Photos from the sprint wall.",
          "How Northwind cut planning time in half.",
          "Best posts and product updates from the month.",
          "Practical tips, one image each.",
          "Two-minute walkthrough of the editor.",
        ],
      },
    }),
    feature("campaign", "Campaign", "Flag", "Group pieces into campaigns.", {
      properties: [
        select("Campaign", [
          ["Autumn launch", "orange"],
          ["Customer stories", "green"],
          ["Brand", "purple"],
        ]),
      ],
      samples: {
        Campaign: ["Autumn launch", "Brand", "Customer stories", null, "Brand", "Autumn launch"],
      },
    }),
    feature("link", "Link", "Link", "Where the piece is published.", {
      properties: [url("Link")],
      samples: { Link: [null, null, null, null, "https://www.linkedin.com/posts/example"] },
    }),
    feature("assets", "Attach file", "Paperclip", "Images, drafts and video files.", {
      properties: [files("Assets")],
    }),
  ],
};

const hiring: DatabaseTemplate = {
  id: "hiring",
  name: "Hiring Pipeline",
  description:
    "Open roles and candidates as linked data sources, with a stage board and interviews.",
  emoji: "🧑‍💼",
  tint: "blue",
  category: "people",
  keywords: ["recruiting", "ats", "candidates", "interviews", "jobs", "hr"],
  sources: [
    {
      key: "candidates",
      title: "Candidates",
      emoji: "🙋",
      titleName: "Name",
      properties: [
        statusNamed(
          "Stage",
          ["Applied", "default", "todo"],
          ["Screen", "yellow", "in_progress"],
          ["Interview", "blue", "in_progress"],
          ["Offer", "purple", "in_progress"],
          ["Hired", "green", "complete"],
          ["Rejected", "red", "complete"],
        ),
        relation("Role", "roles", { limit: "single", reverse: "Candidates" }),
        email("Email"),
        person("Interviewer"),
      ],
      views: [
        {
          name: "Pipeline",
          layout: "board",
          icon: "SquareKanban",
          group: { property: "Stage" },
          properties: ["Role", "Interviewer", "Rating"],
        },
        { name: "All Candidates", layout: "table", icon: "Users" },
        {
          name: "My Interviews",
          layout: "table",
          icon: "User",
          filter: where(
            { property: "Interviewer", operator: "contains", value: "@me" },
            notDone("Stage"),
          ),
          sorts: [{ property: "Interview date", direction: "asc" }],
          properties: ["Stage", "Role", "Interview date", "Rating"],
        },
        {
          name: "Interviews",
          layout: "calendar",
          icon: "Calendar",
          date: "Interview date",
          properties: ["Role", "Interviewer"],
        },
      ],
      rows: [
        {
          title: "Sam Rivera",
          values: {
            Stage: "Interview",
            Role: "Senior Product Designer",
            Email: "sam@example.com",
            Interviewer: "@me",
          },
        },
        {
          title: "Priya Shah",
          values: { Stage: "Screen", Role: "Backend Engineer", Email: "priya@example.com" },
        },
        {
          title: "Alex Chen",
          values: {
            Stage: "Offer",
            Role: "Backend Engineer",
            Email: "alex@example.com",
            Interviewer: "@me",
          },
        },
        {
          title: "Jordan Lee",
          values: { Stage: "Applied", Role: "Customer Success Lead", Email: "jordan@example.com" },
        },
        {
          title: "Noor Haddad",
          values: {
            Stage: "Interview",
            Role: "Senior Product Designer",
            Email: "noor@example.com",
            Interviewer: "@me",
          },
        },
        {
          title: "Chris Dubois",
          values: { Stage: "Rejected", Role: "Backend Engineer", Email: "chris@example.com" },
        },
      ],
      pages: [
        {
          title: "Interview scorecard",
          icon: "📋",
          values: { Stage: "Interview" },
          body: [
            callout(
              "Write this within an hour of the interview, before talking to others.",
              "⏱️",
              "yellow",
            ),
            h(3, "Summary"),
            p(""),
            h(3, "Strengths"),
            bullet(""),
            h(3, "Concerns"),
            bullet(""),
            h(3, "Recommendation"),
            todo("Strong yes"),
            todo("Yes"),
            todo("No"),
          ],
        },
      ],
    },
    {
      key: "roles",
      title: "Roles",
      emoji: "📌",
      titleName: "Role",
      properties: [
        select("Team", [
          ["Engineering", "blue"],
          ["Design", "pink"],
          ["Customer success", "green"],
        ]),
        select("Status", [
          ["Open", "green"],
          ["On hold", "yellow"],
          ["Filled", "gray"],
        ]),
        person("Hiring manager"),
        select("Location", [
          ["Remote", "blue"],
          ["Hybrid", "purple"],
          ["On-site", "orange"],
        ]),
      ],
      views: [
        { name: "Roles", layout: "table", icon: "Briefcase" },
        {
          name: "Open Roles",
          layout: "gallery",
          icon: "Megaphone",
          filter: where({ property: "Status", operator: "is", value: "Open" }),
          properties: ["Team", "Location", "Hiring manager"],
          options: { cardPreview: "none" },
        },
      ],
      rows: [
        {
          title: "Senior Product Designer",
          values: { Team: "Design", Status: "Open", "Hiring manager": "@me", Location: "Hybrid" },
        },
        {
          title: "Backend Engineer",
          values: { Team: "Engineering", Status: "Open", Location: "Remote" },
        },
        {
          title: "Customer Success Lead",
          values: { Team: "Customer success", Status: "On hold", Location: "On-site" },
        },
      ],
    },
  ],
  features: [
    feature("rating", "Rating", "Star", "A one to five star rating.", {
      on: true,
      properties: [
        select("Rating", [
          ["★★★★★", "yellow"],
          ["★★★★", "yellow"],
          ["★★★", "orange"],
          ["★★", "gray"],
          ["★", "gray"],
        ]),
      ],
      samples: { Rating: ["★★★★", "★★★", "★★★★★", null, "★★★★", "★★"] },
    }),
    feature("interview-date", "Interview date", "CalendarClock", "Adds an interview calendar.", {
      on: true,
      properties: [date("Interview date")],
      samples: {
        "Interview date": ["+2d 11:00", "+4d 15:00", "-3d 10:00", null, "+1d 14:30", "-8d 09:30"],
      },
    }),
    feature("source", "Source", "Megaphone", "Where each candidate came from.", {
      on: true,
      properties: [
        select("Source", [
          ["Referral", "green"],
          ["LinkedIn", "blue"],
          ["Careers page", "purple"],
          ["Agency", "orange"],
        ]),
      ],
      samples: {
        Source: ["Referral", "LinkedIn", "Careers page", "LinkedIn", "Referral", "Agency"],
      },
    }),
    feature("cv", "CV", "Paperclip", "CVs and portfolios.", {
      properties: [files("CV")],
    }),
    feature("linkedin", "LinkedIn", "Linkedin", "Profile links.", {
      properties: [url("LinkedIn")],
      samples: {
        LinkedIn: [
          "https://www.linkedin.com/in/example-sam",
          "https://www.linkedin.com/in/example-priya",
        ],
      },
    }),
    feature("salary", "Expected salary", "Banknote", "What each candidate is asking for.", {
      properties: [money("Expected salary")],
      samples: { "Expected salary": ["78000", "70000", "82000", "55000", "75000", "68000"] },
    }),
    feature("notes", "Notes", "AlignLeft", "A short note on each candidate.", {
      properties: [text("Notes")],
      samples: {
        Notes: [
          "Strong systems thinking, great portfolio.",
          "Moving from fintech; keen on Go.",
          "Accepted verbally, waiting on references.",
          "",
          "Ran design ops at a 200-person company.",
          "",
        ],
      },
    }),
  ],
};

const inventory: DatabaseTemplate = {
  id: "inventory",
  name: "Inventory",
  description: "Products and suppliers, linked, with stock levels, low-stock alerts and value.",
  emoji: "📦",
  tint: "yellow",
  category: "finance",
  keywords: ["stock", "products", "warehouse", "suppliers", "shop"],
  sources: [
    {
      key: "products",
      title: "Products",
      emoji: "🏷️",
      titleName: "Product",
      properties: [
        { name: "SKU", type: "text" },
        number("In stock"),
        select("Category", [
          ["Hardware", "gray"],
          ["Packaging", "brown"],
          ["Accessories", "blue"],
          ["Apparel", "pink"],
        ]),
        relation("Supplier", "suppliers", { limit: "single", reverse: "Products" }),
        money("Unit cost"),
      ],
      views: [
        {
          name: "All Products",
          layout: "table",
          icon: "Package",
          aggregations: { "In stock": "sum", "Stock value": "sum" },
        },
        {
          name: "Low Stock",
          layout: "table",
          icon: "TriangleAlert",
          filter: where({ property: "Low stock", operator: "is", value: true }),
          sorts: [{ property: "In stock", direction: "asc" }],
          requires: ["reorder"],
        },
        {
          name: "By Category",
          layout: "board",
          icon: "Boxes",
          group: { property: "Category" },
          properties: ["SKU", "In stock", "Supplier"],
        },
      ],
      rows: [
        {
          title: "USB-C cable kit",
          values: {
            SKU: "CK-001",
            "In stock": "120",
            Category: "Accessories",
            Supplier: "Acme Supply",
            "Unit cost": "4.20",
          },
        },
        {
          title: "Shipping box (medium)",
          values: {
            SKU: "SB-012",
            "In stock": "40",
            Category: "Packaging",
            Supplier: "Globex Packaging",
            "Unit cost": "0.85",
          },
        },
        {
          title: "Laptop stand",
          values: {
            SKU: "LS-104",
            "In stock": "8",
            Category: "Hardware",
            Supplier: "Acme Supply",
            "Unit cost": "18.50",
          },
        },
        {
          title: "Logo tote bag",
          values: {
            SKU: "TB-220",
            "In stock": "65",
            Category: "Apparel",
            Supplier: "Initech Textiles",
            "Unit cost": "3.10",
          },
        },
        {
          title: "Wireless mouse",
          values: {
            SKU: "WM-310",
            "In stock": "4",
            Category: "Hardware",
            Supplier: "Acme Supply",
            "Unit cost": "11.00",
          },
        },
        {
          title: "Bubble wrap roll",
          values: {
            SKU: "BW-050",
            "In stock": "15",
            Category: "Packaging",
            Supplier: "Globex Packaging",
            "Unit cost": "6.75",
          },
        },
      ],
    },
    {
      key: "suppliers",
      title: "Suppliers",
      emoji: "🚚",
      titleName: "Supplier",
      properties: [email("Contact"), phone("Phone"), url("Website"), number("Lead time (days)")],
      views: [{ name: "Suppliers", layout: "table", icon: "Truck" }],
      rows: [
        {
          title: "Acme Supply",
          values: {
            Contact: "orders@acme.example.com",
            Phone: "+44 161 496 0001",
            Website: "https://acme.example.com",
            "Lead time (days)": "5",
          },
        },
        {
          title: "Globex Packaging",
          values: {
            Contact: "sales@globex.example.com",
            Website: "https://globex.example.com",
            "Lead time (days)": "3",
          },
        },
        {
          title: "Initech Textiles",
          values: {
            Contact: "hello@initech.example.com",
            Phone: "+44 113 496 0123",
            "Lead time (days)": "14",
          },
        },
      ],
    },
  ],
  features: [
    feature(
      "reorder",
      "Low stock alerts",
      "TriangleAlert",
      "A reorder level, a Low stock flag and view.",
      {
        on: true,
        properties: [
          number("Reorder level"),
          formula("Low stock", 'prop("In stock") <= prop("Reorder level")'),
        ],
        samples: { "Reorder level": ["30", "25", "10", "20", "10", "10"] },
      },
    ),
    feature("value", "Stock value", "Coins", "Units in stock times unit cost.", {
      on: true,
      properties: [
        formula("Stock value", 'prop("In stock") * prop("Unit cost")', {
          numberFormat: "currency_gbp",
        }),
      ],
    }),
    feature("location", "Location", "Warehouse", "Where each product is stored.", {
      properties: [
        select("Location", [
          ["Warehouse A", "blue"],
          ["Warehouse B", "purple"],
          ["Shop floor", "green"],
        ]),
      ],
      samples: {
        Location: [
          "Warehouse A",
          "Warehouse B",
          "Shop floor",
          "Warehouse A",
          "Shop floor",
          "Warehouse B",
        ],
      },
    }),
    feature("restocked", "Last restocked", "CalendarCheck", "When stock last arrived.", {
      properties: [date("Last restocked")],
      samples: { "Last restocked": ["-6d", "-14d", "-30d", "-3d", "-45d", "-10d"] },
    }),
    feature("photo", "Photo", "Image", "A product photo.", {
      properties: [files("Photo")],
    }),
  ],
};

const budget: DatabaseTemplate = {
  id: "budget",
  name: "Budget",
  description: "Log income and spending by category, and see this month and where it goes.",
  emoji: "💸",
  tint: "green",
  category: "finance",
  keywords: ["expenses", "spending", "money", "finance", "personal finance", "transactions"],
  sources: [
    {
      key: "transactions",
      title: "Budget",
      titleName: "Item",
      properties: [
        money("Amount"),
        select("Category", [
          ["Housing", "brown"],
          ["Groceries", "green"],
          ["Transport", "blue"],
          ["Eating out", "orange"],
          ["Subscriptions", "purple"],
          ["Health", "pink"],
          ["Income", "gray"],
        ]),
        date("Date"),
      ],
      views: [
        {
          name: "All Transactions",
          layout: "table",
          icon: "Receipt",
          sorts: [{ property: "Date", direction: "desc" }],
          aggregations: { Amount: "sum" },
        },
        {
          name: "This Month",
          layout: "table",
          icon: "CalendarDays",
          filter: where({ property: "Date", operator: "is_within", value: { kind: "this_month" } }),
          sorts: [{ property: "Date", direction: "desc" }],
          aggregations: { Amount: "sum" },
        },
        {
          name: "By Category",
          layout: "chart",
          icon: "ChartPie",
          filter: where({ property: "Type", operator: "is", value: "Expense" }),
          chart: { type: "donut", x: "Category", aggregate: "sum", of: "Amount" },
        },
        {
          name: "Calendar",
          layout: "calendar",
          icon: "Calendar",
          date: "Date",
          properties: ["Amount"],
        },
      ],
      rows: [
        { title: "Rent", icon: "🏠", values: { Amount: "1250", Category: "Housing", Date: "-1d" } },
        {
          title: "Salary",
          icon: "💼",
          values: { Amount: "3200", Category: "Income", Date: "-2d" },
        },
        {
          title: "Weekly shop",
          icon: "🛒",
          values: { Amount: "64.20", Category: "Groceries", Date: "-2d" },
        },
        {
          title: "Monthly travel pass",
          icon: "🚆",
          values: { Amount: "142", Category: "Transport", Date: "-3d" },
        },
        {
          title: "Dinner with friends",
          icon: "🍝",
          values: { Amount: "48.50", Category: "Eating out", Date: "-4d" },
        },
        {
          title: "Music streaming",
          icon: "🎧",
          values: { Amount: "10.99", Category: "Subscriptions", Date: "-5d" },
        },
        {
          title: "Gym membership",
          icon: "🏋️",
          values: { Amount: "35", Category: "Health", Date: "-6d" },
        },
        {
          title: "Corner shop",
          icon: "🥐",
          values: { Amount: "8.40", Category: "Groceries", Date: "+0d" },
        },
      ],
    },
  ],
  features: [
    feature(
      "type",
      "Income or expense",
      "ArrowUpRight",
      "Mark each line as income or an expense.",
      {
        on: true,
        properties: [
          select("Type", [
            ["Expense", "red"],
            ["Income", "green"],
          ]),
        ],
        samples: {
          Type: [
            "Expense",
            "Income",
            "Expense",
            "Expense",
            "Expense",
            "Expense",
            "Expense",
            "Expense",
          ],
        },
      },
    ),
    feature(
      "method",
      "Payment method",
      "CreditCard",
      "Card, cash, bank transfer or direct debit.",
      {
        on: true,
        properties: [
          select("Method", [
            ["Card", "blue"],
            ["Cash", "green"],
            ["Bank transfer", "purple"],
            ["Direct debit", "orange"],
          ]),
        ],
        samples: {
          Method: [
            "Direct debit",
            "Bank transfer",
            "Card",
            "Card",
            "Card",
            "Direct debit",
            "Direct debit",
            "Cash",
          ],
        },
      },
    ),
    feature("need", "Need or want", "Scale", "Separate essentials from treats.", {
      properties: [
        select("Need or want", [
          ["Need", "blue"],
          ["Want", "pink"],
        ]),
      ],
      samples: {
        "Need or want": ["Need", null, "Need", "Need", "Want", "Want", "Want", "Want"],
      },
    }),
    feature("recurring", "Recurring", "Repeat", "Tick the payments that repeat each month.", {
      properties: [checkbox("Recurring")],
      samples: { Recurring: ["yes", "yes", "no", "yes", "no", "yes", "yes", "no"] },
    }),
    feature("paid-by", "Paid by", "User", "Who paid, for shared budgets.", {
      properties: [person("Paid by")],
      samples: { "Paid by": ["@me", null, "@me", "@me", "@me", "@me", "@me", "@me"] },
    }),
    feature("receipt", "Attach file", "Paperclip", "Receipts and invoices.", {
      properties: [files("Receipt")],
    }),
    feature("notes", "Notes", "AlignLeft", "Anything worth remembering.", {
      properties: [text("Notes")],
      samples: { Notes: [null, null, "Big shop for the week", null, "Birthday dinner for Ana"] },
    }),
  ],
};

export const BUSINESS_TEMPLATES: DatabaseTemplate[] = [crm, content, hiring, inventory, budget];
