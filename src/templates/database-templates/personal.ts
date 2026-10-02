import { bullet, h, numbered, p, todo } from "../build";
import {
  url,
  type DatabaseTemplate,
  type DatabaseTemplateFeature,
  checkbox,
  date,
  email,
  feature,
  files,
  money,
  multi,
  notDone,
  number,
  person,
  select,
  status,
  statusNamed,
  text,
  where,
} from "../database-kit";

const stars = (name = "Rating") =>
  select(name, [
    ["★★★★★", "yellow"],
    ["★★★★", "yellow"],
    ["★★★", "orange"],
    ["★★", "gray"],
    ["★", "gray"],
  ]);

const reading: DatabaseTemplate = {
  id: "reading-list",
  name: "Reading List",
  description: "Books, articles and podcasts from to-read to finished, with ratings and notes.",
  emoji: "📖",
  tint: "brown",
  category: "personal",
  keywords: ["books", "articles", "podcasts", "library", "goodreads"],
  sources: [
    {
      key: "reading",
      title: "Reading List",
      titleName: "Title",
      properties: [
        text("Author"),
        select("Type", [
          ["Book", "brown"],
          ["Article", "blue"],
          ["Podcast", "purple"],
          ["Paper", "pink"],
        ]),
        status(
          ["To read", "default", "todo"],
          ["Reading", "blue", "in_progress"],
          ["Finished", "green", "complete"],
        ),
      ],
      views: [
        {
          name: "Library",
          layout: "gallery",
          icon: "Library",
          properties: ["Author", "Status", "Rating"],
          options: { cardPreview: "none" },
        },
        {
          name: "Currently Reading",
          layout: "list",
          icon: "BookOpen",
          filter: where({ property: "Status", operator: "group_is", value: "in_progress" }),
          properties: ["Author", "Type", "Started"],
        },
        {
          name: "By Status",
          layout: "board",
          icon: "CircleArrowRight",
          group: { property: "Status" },
          properties: ["Author", "Type", "Rating"],
        },
        { name: "All Items", layout: "table", icon: "Star" },
      ],
      rows: [
        {
          title: "The Design of Everyday Things",
          icon: "📕",
          values: { Author: "Don Norman", Type: "Book", Status: "Reading" },
        },
        {
          title: "Shape Up",
          icon: "📗",
          values: { Author: "Ryan Singer", Type: "Book", Status: "To read" },
        },
        {
          title: "Thinking, Fast and Slow",
          icon: "📘",
          values: { Author: "Daniel Kahneman", Type: "Book", Status: "Finished" },
        },
        {
          title: "Project Hail Mary",
          icon: "🚀",
          values: { Author: "Andy Weir", Type: "Book", Status: "Finished" },
        },
        {
          title: "Choose Boring Technology",
          icon: "📰",
          values: { Author: "Dan McKinley", Type: "Article", Status: "Finished" },
        },
        {
          title: "Hidden Brain: the science of habits",
          icon: "🎧",
          values: { Author: "Shankar Vedantam", Type: "Podcast", Status: "To read" },
        },
      ],
      pages: [
        {
          title: "Book notes",
          icon: "📒",
          values: { Type: "Book", Status: "Reading" },
          body: [
            h(3, "In three sentences"),
            p(""),
            h(3, "Favourite quotes"),
            bullet(""),
            h(3, "What I will do differently"),
            todo(""),
          ],
        },
      ],
    },
  ],
  features: [
    feature("rating", "Rating", "Star", "Rate what you finish.", {
      on: true,
      properties: [stars()],
      samples: { Rating: [null, null, "★★★★", "★★★★★", "★★★★", null] },
    }),
    feature("genre", "Genre", "Tags", "Tag by topic.", {
      on: true,
      properties: [
        multi("Genre", [
          ["Design", "pink"],
          ["Business", "blue"],
          ["Psychology", "purple"],
          ["Fiction", "orange"],
          ["Engineering", "gray"],
        ]),
      ],
      samples: {
        Genre: ["Design", "Business", "Psychology", "Fiction", "Engineering", "Psychology"],
      },
    }),
    feature("dates", "Reading dates", "CalendarRange", "When you started and finished.", {
      on: true,
      properties: [date("Started"), date("Finished")],
      samples: {
        Started: ["-12d", null, "-80d", "-40d", "-21d"],
        Finished: [null, null, "-52d", "-18d", "-20d"],
      },
    }),
    feature("takeaway", "Key takeaway", "Lightbulb", "The one idea you want to remember.", {
      properties: [text("Key takeaway")],
      samples: {
        "Key takeaway": [
          "Good design makes the right action obvious.",
          null,
          "Slow down for decisions that matter.",
          "Science is a team sport.",
          "Innovation tokens are scarce; spend them wisely.",
        ],
      },
    }),
    feature("link", "Link", "Link", "Where to find it.", {
      properties: [url("Link")],
      samples: {
        Link: [null, "https://basecamp.com/shapeup", null, null, "https://boringtechnology.club"],
      },
    }),
    feature("recommended-by", "Recommended by", "Users", "Who suggested it.", {
      properties: [text("Recommended by")],
      samples: { "Recommended by": ["Ana", "Work book club", null, "Sam", "Tom"] },
    }),
  ],
};

const habit = (
  id: string,
  label: string,
  icon: string,
  on: boolean,
  days: string,
): DatabaseTemplateFeature =>
  feature(id, label, icon, `A daily ${label.toLowerCase()} checkbox.`, {
    on,
    properties: [checkbox(label)],
    samples: { [label]: [...days].map((d) => (d === "1" ? "yes" : "no")) },
  });

const HABITS: [string, string, string, boolean, string][] = [
  ["exercise", "Exercise", "Dumbbell", true, "1101011"],
  ["read", "Read", "BookOpen", true, "1111011"],
  ["meditate", "Meditate", "Brain", true, "0110111"],
  ["sleep", "8h sleep", "Moon", true, "1011101"],
  ["water", "Drink water", "GlassWater", false, "1111110"],
  ["journal", "Journal", "NotebookPen", false, "0101011"],
  ["walk", "10k steps", "Footprints", false, "1001101"],
];

const habits: DatabaseTemplate = {
  id: "habit-tracker",
  name: "Habit Tracker",
  description: "Tick off daily habits, see this week at a glance and spot streaks on a calendar.",
  emoji: "🌱",
  tint: "yellow",
  category: "personal",
  keywords: ["habits", "routine", "streak", "daily", "wellbeing", "journal"],
  sources: [
    {
      key: "days",
      title: "Habit Tracker",
      titleName: "Day",
      properties: [date("Date")],
      views: [
        {
          name: "This Week",
          layout: "table",
          icon: "CalendarCheck",
          filter: where({ property: "Date", operator: "is_within", value: { kind: "this_week" } }),
          sorts: [{ property: "Date", direction: "desc" }],
        },
        {
          name: "Calendar",
          layout: "calendar",
          icon: "Calendar",
          date: "Date",
          properties: ["Score", "Mood"],
        },
        {
          name: "Score",
          layout: "chart",
          icon: "ChartColumn",
          chart: { type: "bar", x: "Date", bucket: "day", aggregate: "sum", of: "Score" },
          requires: ["score"],
        },
        {
          name: "Log",
          layout: "table",
          icon: "List",
          sorts: [{ property: "Date", direction: "desc" }],
        },
      ],
      rows: [
        { title: "{-6d}", values: { Date: "-6d" } },
        { title: "{-5d}", values: { Date: "-5d" } },
        { title: "{-4d}", values: { Date: "-4d" } },
        { title: "{-3d}", values: { Date: "-3d" } },
        { title: "{-2d}", values: { Date: "-2d" } },
        { title: "{-1d}", values: { Date: "-1d" } },
        { title: "{+0d}", values: { Date: "+0d" } },
      ],
      pages: [
        {
          title: "New day",
          icon: "🌱",
          body: [h(3, "Today I am grateful for"), bullet(""), h(3, "Notes"), p("")],
        },
      ],
    },
  ],
  features: [
    ...HABITS.map(([id, label, icon, on, days]) => habit(id, label, icon, on, days)),
    feature("score", "Daily score", "Percent", "How many of your habits you ticked.", {
      on: true,
      properties: [
        {
          name: "Score",
          type: "formula",
          config: { numberFormat: "percent", precision: 0, showAs: "ring", divideBy: 1 },
          expression: (present) => {
            const names = HABITS.map(([, label]) => label).filter((label) => present.has(label));
            if (!names.length) return "0";
            const sum = names.map((name) => `if(prop("${name}"), 1, 0)`).join(" + ");
            return `(${sum}) / ${names.length}`;
          },
        },
      ],
    }),
    feature("mood", "Mood", "Smile", "How the day felt.", {
      properties: [
        select("Mood", [
          ["Great", "green"],
          ["Good", "blue"],
          ["Okay", "yellow"],
          ["Low", "gray"],
        ]),
      ],
      samples: { Mood: ["Good", "Great", "Okay", "Good", "Low", "Great", "Good"] },
    }),
  ],
};

const jobs: DatabaseTemplate = {
  id: "job-applications",
  name: "Job Applications",
  description: "Every application from wishlist to offer, with follow-ups and salary.",
  emoji: "💼",
  tint: "purple",
  category: "personal",
  keywords: ["job search", "career", "applications", "interviews", "jobs"],
  sources: [
    {
      key: "applications",
      title: "Job Applications",
      titleName: "Company",
      properties: [
        text("Position"),
        statusNamed(
          "Stage",
          ["Wishlist", "default", "todo"],
          ["Applied", "blue", "in_progress"],
          ["Interviewing", "purple", "in_progress"],
          ["Offer", "yellow", "in_progress"],
          ["Accepted", "green", "complete"],
          ["Rejected", "red", "complete"],
        ),
        date("Applied on"),
      ],
      views: [
        {
          name: "Pipeline",
          layout: "board",
          icon: "SquareKanban",
          group: { property: "Stage" },
          properties: ["Position", "Salary", "Follow-up"],
        },
        {
          name: "Active",
          layout: "table",
          icon: "Briefcase",
          filter: where(notDone("Stage")),
          sorts: [{ property: "Follow-up", direction: "asc" }],
        },
        {
          name: "Follow-ups",
          layout: "calendar",
          icon: "CalendarClock",
          date: "Follow-up",
          properties: ["Stage"],
        },
        {
          name: "All Applications",
          layout: "table",
          icon: "Star",
          sorts: [{ property: "Applied on", direction: "desc" }],
        },
      ],
      rows: [
        {
          title: "Northwind Studio",
          values: { Position: "Product Designer", Stage: "Interviewing", "Applied on": "-12d" },
        },
        {
          title: "Lumen Health",
          values: { Position: "UX Researcher", Stage: "Applied", "Applied on": "-5d" },
        },
        {
          title: "Fabrikam",
          values: { Position: "Frontend Engineer", Stage: "Offer", "Applied on": "-30d" },
        },
        { title: "Tailspin Travel", values: { Position: "Design Lead", Stage: "Wishlist" } },
        {
          title: "Contoso",
          values: { Position: "Product Designer", Stage: "Rejected", "Applied on": "-40d" },
        },
        {
          title: "Blue Yonder",
          values: { Position: "Senior Product Designer", Stage: "Applied", "Applied on": "-2d" },
        },
      ],
      pages: [
        {
          title: "Interview prep",
          icon: "🗒️",
          values: { Stage: "Interviewing" },
          body: [
            h(3, "About the company"),
            p(""),
            h(3, "Why I want this role"),
            p(""),
            h(3, "Stories to tell"),
            bullet("A project I led"),
            bullet("A time something went wrong"),
            h(3, "Questions to ask"),
            todo("What does success look like in six months?"),
            todo("How does the team make decisions?"),
          ],
        },
      ],
    },
  ],
  features: [
    feature("salary", "Salary", "Banknote", "Advertised or offered salary.", {
      on: true,
      properties: [money("Salary")],
      samples: { Salary: ["62000", "55000", "70000", "85000", "60000", "75000"] },
    }),
    feature("follow-up", "Follow-up", "CalendarClock", "When to chase, with a calendar.", {
      on: true,
      properties: [date("Follow-up")],
      samples: { "Follow-up": ["+2d", "+5d", "+1d", "+14d", null, "+9d"] },
    }),
    feature("work-mode", "Work mode", "House", "Remote, hybrid or on-site, and where.", {
      on: true,
      properties: [
        select("Work mode", [
          ["Remote", "green"],
          ["Hybrid", "blue"],
          ["On-site", "orange"],
        ]),
        text("Location"),
      ],
      samples: {
        "Work mode": ["Hybrid", "Remote", "On-site", "Hybrid", "Hybrid", "Remote"],
        Location: ["London", "Anywhere in the UK", "Manchester", "Bristol", "London", "Europe"],
      },
    }),
    feature("posting", "Job posting", "Link", "A link to the advert.", {
      on: true,
      properties: [url("Job posting")],
      samples: {
        "Job posting": [
          "https://example.com/jobs/northwind-designer",
          "https://example.com/jobs/lumen-researcher",
          "https://example.com/jobs/fabrikam-frontend",
          "https://example.com/jobs/tailspin-lead",
        ],
      },
    }),
    feature("contact", "Contact", "Contact", "Recruiter or hiring manager.", {
      properties: [text("Contact"), email("Contact email")],
      samples: {
        Contact: ["Priya (recruiter)", null, "Lena Ortiz", null, null, "Sam (hiring manager)"],
        "Contact email": ["priya@northwind.example.com", null, "lena@fabrikam.example.com"],
      },
    }),
    feature("excitement", "Excitement", "Heart", "How much you want it.", {
      properties: [stars("Excitement")],
      samples: { Excitement: ["★★★★★", "★★★", "★★★★", "★★★★★", "★★★", "★★★★"] },
    }),
    feature("documents", "Attach file", "Paperclip", "CV and cover letter versions.", {
      properties: [files("Documents")],
    }),
  ],
};

const travel: DatabaseTemplate = {
  id: "travel",
  name: "Travel Planner",
  description: "An itinerary day by day, bookings and costs, plus a packing list.",
  emoji: "✈️",
  tint: "blue",
  category: "personal",
  keywords: ["trip", "holiday", "vacation", "itinerary", "packing"],
  sources: [
    {
      key: "itinerary",
      title: "Itinerary",
      emoji: "🗺️",
      titleName: "Plan",
      properties: [
        date("Date"),
        select("Type", [
          ["Flight", "blue"],
          ["Stay", "purple"],
          ["Activity", "green"],
          ["Food", "orange"],
          ["Transport", "gray"],
        ]),
        checkbox("Booked"),
      ],
      views: [
        {
          name: "Itinerary",
          layout: "table",
          icon: "Route",
          sorts: [{ property: "Date", direction: "asc" }],
          aggregations: { Cost: "sum" },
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
          properties: ["Date", "Cost", "Booked"],
        },
        {
          name: "To Book",
          layout: "table",
          icon: "Ticket",
          filter: where({ property: "Booked", operator: "is", value: false }),
          sorts: [{ property: "Date", direction: "asc" }],
        },
      ],
      rows: [
        {
          title: "Flight to Lisbon",
          icon: "🛫",
          values: { Date: "+14d 07:40", Type: "Flight", Booked: "yes" },
        },
        {
          title: "Check in: Alfama apartment",
          icon: "🏠",
          values: { Date: "+14d -> +18d", Type: "Stay", Booked: "yes" },
        },
        {
          title: "Tram 28 and the castle",
          icon: "🚋",
          values: { Date: "+15d 10:00", Type: "Activity", Booked: "no" },
        },
        {
          title: "Dinner at Taberna da Rua",
          icon: "🍷",
          values: { Date: "+15d 20:00", Type: "Food", Booked: "no" },
        },
        {
          title: "Day trip to Sintra",
          icon: "🏰",
          values: { Date: "+16d 09:00", Type: "Activity", Booked: "yes" },
        },
        {
          title: "Pastéis de Belém",
          icon: "🥧",
          values: { Date: "+17d 11:00", Type: "Food", Booked: "no" },
        },
        {
          title: "Train to Cascais",
          icon: "🚆",
          values: { Date: "+17d 15:00", Type: "Transport", Booked: "no" },
        },
        {
          title: "Flight home",
          icon: "🛬",
          values: { Date: "+18d 18:15", Type: "Flight", Booked: "yes" },
        },
      ],
    },
    {
      key: "packing",
      title: "Packing List",
      emoji: "🧳",
      titleName: "Item",
      properties: [
        checkbox("Packed"),
        select("Category", [
          ["Documents", "red"],
          ["Clothes", "blue"],
          ["Toiletries", "green"],
          ["Tech", "purple"],
        ]),
      ],
      views: [
        {
          name: "Packing",
          layout: "table",
          icon: "Luggage",
          group: { property: "Category" },
        },
      ],
      rows: [
        { title: "Passport", values: { Packed: "yes", Category: "Documents" } },
        { title: "Boarding passes", values: { Packed: "no", Category: "Documents" } },
        { title: "Walking shoes", values: { Packed: "no", Category: "Clothes" } },
        { title: "Light rain jacket", values: { Packed: "yes", Category: "Clothes" } },
        { title: "Sunscreen", values: { Packed: "no", Category: "Toiletries" } },
        { title: "Travel adapter", values: { Packed: "no", Category: "Tech" } },
        { title: "Phone charger", values: { Packed: "yes", Category: "Tech" } },
      ],
    },
  ],
  features: [
    feature("cost", "Cost", "Coins", "What each plan costs, totalled.", {
      on: true,
      properties: [money("Cost")],
      samples: { Cost: ["96", "540", "3", "45", "38", "6", "4.50", "104"] },
    }),
    feature("location", "Location", "MapPin", "Address or area.", {
      on: true,
      properties: [text("Location")],
      samples: {
        Location: [
          "LGW → LIS",
          "Rua de São Miguel",
          "Largo Martim Moniz",
          "Alfama",
          "Sintra",
          "Belém",
          "Cais do Sodré",
          "LIS → LGW",
        ],
      },
    }),
    feature("confirmation", "Confirmation #", "Hash", "Booking references.", {
      properties: [text("Confirmation")],
      samples: {
        Confirmation: ["TP4XZ2", "HM-88213", null, null, "SIN-2041", null, null, "TP7QR9"],
      },
    }),
    feature("link", "Link", "Link", "Bookings and tickets online.", {
      on: true,
      properties: [url("Link")],
      samples: {
        Link: [
          "https://example.com/bookings/flight-out",
          "https://example.com/bookings/apartment",
          null,
          "https://example.com/restaurants/taberna",
          "https://example.com/tours/sintra",
        ],
      },
    }),
    feature("notes", "Notes", "AlignLeft", "Tips and reminders.", {
      properties: [text("Notes")],
      samples: {
        Notes: [
          "Check in online 24h before.",
          "Key in the lockbox, code by email.",
          "Go early to beat the queue.",
          "Book a table for two.",
          "Pena Palace first, then Quinta da Regaleira.",
        ],
      },
    }),
    feature("tickets", "Attach file", "Paperclip", "Tickets and confirmations.", {
      properties: [files("Tickets")],
    }),
    feature("travellers", "Travellers", "Users", "Who each plan is for.", {
      properties: [person("Travellers")],
      samples: { Travellers: ["@me", "@me", "@me", "@me", "@me", "@me", "@me", "@me"] },
    }),
  ],
};

const recipes: DatabaseTemplate = {
  id: "recipes",
  name: "Recipes",
  description: "A recipe box with photos-style cards, quick meals and favourites.",
  emoji: "🍳",
  tint: "orange",
  category: "personal",
  keywords: ["cooking", "food", "meal plan", "kitchen", "cookbook"],
  sources: [
    {
      key: "recipes",
      title: "Recipes",
      titleName: "Recipe",
      properties: [
        multi("Meal", [
          ["Breakfast", "yellow"],
          ["Lunch", "green"],
          ["Dinner", "blue"],
          ["Dessert", "pink"],
        ]),
        number("Time (min)"),
        select("Cuisine", [
          ["Italian", "green"],
          ["Mexican", "orange"],
          ["Indian", "yellow"],
          ["Japanese", "red"],
          ["British", "blue"],
          ["American", "purple"],
        ]),
      ],
      views: [
        {
          name: "Recipe Box",
          layout: "gallery",
          icon: "ChefHat",
          properties: ["Meal", "Time (min)", "Diet", "Rating"],
          options: { cardPreview: "none" },
        },
        {
          name: "Quick Meals",
          layout: "table",
          icon: "Timer",
          filter: where({ property: "Time (min)", operator: "less_than_or_equal", value: 30 }),
          sorts: [{ property: "Time (min)", direction: "asc" }],
        },
        {
          name: "Favorites",
          layout: "gallery",
          icon: "Heart",
          filter: where({ property: "Favorite", operator: "is", value: true }),
          properties: ["Meal", "Time (min)"],
          options: { cardPreview: "none" },
          requires: ["favorite"],
        },
        {
          name: "By Meal",
          layout: "board",
          icon: "Utensils",
          group: { property: "Meal" },
          properties: ["Time (min)", "Cuisine"],
        },
      ],
      rows: [
        {
          title: "Weeknight carbonara",
          icon: "🍝",
          values: { Meal: "Dinner", "Time (min)": "25", Cuisine: "Italian" },
          body: [
            h(2, "Ingredients"),
            bullet("200g spaghetti"),
            bullet("100g guanciale or pancetta"),
            bullet("2 eggs and 1 yolk"),
            bullet("50g pecorino, finely grated"),
            bullet("Black pepper"),
            h(2, "Method"),
            numbered("Cook the pasta in well-salted water."),
            numbered("Crisp the guanciale in a dry pan."),
            numbered("Whisk the eggs, cheese and lots of pepper."),
            numbered(
              "Toss the pasta with the pan off the heat, then the egg mix and a splash of pasta water.",
            ),
          ],
        },
        {
          title: "Black bean tacos",
          icon: "🌮",
          values: { Meal: "Lunch, Dinner", "Time (min)": "20", Cuisine: "Mexican" },
        },
        {
          title: "Chickpea and spinach curry",
          icon: "🍛",
          values: { Meal: "Dinner", "Time (min)": "35", Cuisine: "Indian" },
        },
        {
          title: "Fluffy pancakes",
          icon: "🥞",
          values: { Meal: "Breakfast", "Time (min)": "15", Cuisine: "American" },
        },
        {
          title: "Miso ramen",
          icon: "🍜",
          values: { Meal: "Dinner", "Time (min)": "45", Cuisine: "Japanese" },
        },
        {
          title: "Lemon drizzle cake",
          icon: "🍋",
          values: { Meal: "Dessert", "Time (min)": "60", Cuisine: "British" },
        },
      ],
      pages: [
        {
          title: "New recipe",
          icon: "🍳",
          body: [
            h(2, "Ingredients"),
            bullet(""),
            h(2, "Method"),
            numbered(""),
            h(2, "Notes"),
            p("What to change next time."),
          ],
        },
      ],
    },
  ],
  features: [
    feature("diet", "Diet", "Salad", "Vegetarian, vegan and other dietary tags.", {
      on: true,
      properties: [
        multi("Diet", [
          ["Vegetarian", "green"],
          ["Vegan", "blue"],
          ["Gluten-free", "yellow"],
          ["Dairy-free", "purple"],
        ]),
      ],
      samples: { Diet: [null, "Vegan", "Vegan, Gluten-free", "Vegetarian", null, "Vegetarian"] },
    }),
    feature("rating", "Rating", "Star", "How good it was.", {
      on: true,
      properties: [stars()],
      samples: { Rating: ["★★★★★", "★★★★", "★★★★★", "★★★★", "★★★", "★★★★★"] },
    }),
    feature("favorite", "Favorite", "Heart", "Mark favourites and add a Favorites view.", {
      on: true,
      properties: [checkbox("Favorite")],
      samples: { Favorite: ["yes", "no", "yes", "no", "no", "yes"] },
    }),
    feature("source", "Source", "Link", "Where the recipe came from.", {
      on: true,
      properties: [url("Source")],
      samples: {
        Source: [
          "https://example.com/recipes/carbonara",
          null,
          "https://example.com/recipes/chickpea-curry",
          null,
          "https://example.com/recipes/miso-ramen",
        ],
      },
    }),
    feature("difficulty", "Difficulty", "Gauge", "Easy, medium or hard.", {
      properties: [
        select("Difficulty", [
          ["Easy", "green"],
          ["Medium", "yellow"],
          ["Hard", "red"],
        ]),
      ],
      samples: { Difficulty: ["Easy", "Easy", "Easy", "Easy", "Hard", "Medium"] },
    }),
    feature("servings", "Servings", "Users", "How many it feeds.", {
      properties: [number("Servings")],
      samples: { Servings: ["2", "4", "4", "3", "2", "8"] },
    }),
    feature("last-cooked", "Last cooked", "CookingPot", "When you last made it.", {
      properties: [date("Last cooked")],
      samples: { "Last cooked": ["-3d", "-10d", "-6d", "-1d", "-30d", "-45d"] },
    }),
  ],
};

export const PERSONAL_TEMPLATES: DatabaseTemplate[] = [reading, habits, jobs, travel, recipes];
