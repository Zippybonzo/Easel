import { bullet, callout, h, p, todo } from "../build";
import {
  url,
  type DatabaseTemplate,
  date,
  feature,
  files,
  multi,
  notDone,
  number,
  pastDue,
  percent,
  relation,
  rollup,
  select,
  status,
  text,
  where,
} from "../database-kit";

const classes: DatabaseTemplate = {
  id: "classes",
  name: "Classes & Assignments",
  description: "Your timetable and every assignment, linked by class, with a due-date calendar.",
  emoji: "🎓",
  tint: "blue",
  category: "school",
  keywords: [
    "university",
    "college",
    "student",
    "homework",
    "coursework",
    "timetable",
    "class schedule",
    "study",
  ],
  sources: [
    {
      key: "assignments",
      title: "Assignments",
      emoji: "📝",
      titleName: "Assignment",
      properties: [
        relation("Class", "classes", { limit: "single", reverse: "Assignments" }),
        date("Due date"),
        status(
          ["Not started", "default", "todo"],
          ["In progress", "blue", "in_progress"],
          ["Submitted", "purple", "complete"],
          ["Graded", "green", "complete"],
        ),
        select("Type", [
          ["Essay", "blue"],
          ["Problem set", "purple"],
          ["Lab report", "green"],
          ["Reading", "brown"],
          ["Exam", "red"],
          ["Presentation", "orange"],
        ]),
      ],
      views: [
        {
          name: "Upcoming",
          layout: "table",
          icon: "Clock",
          filter: where(notDone()),
          sorts: [{ property: "Due date", direction: "asc" }],
        },
        {
          name: "Calendar",
          layout: "calendar",
          icon: "Calendar",
          date: "Due date",
          properties: ["Class", "Type"],
        },
        {
          name: "By Class",
          layout: "board",
          icon: "GraduationCap",
          group: { property: "Class" },
          properties: ["Due date", "Status", "Type"],
        },
        {
          name: "All Assignments",
          layout: "table",
          icon: "Star",
          sorts: [{ property: "Due date", direction: "asc" }],
        },
      ],
      rows: [
        {
          title: "Problem set 3: eigenvalues",
          values: {
            Class: "Linear Algebra",
            "Due date": "+2d",
            Status: "In progress",
            Type: "Problem set",
          },
        },
        {
          title: "Essay: memory and sleep",
          values: {
            Class: "Intro to Psychology",
            "Due date": "+9d",
            Status: "Not started",
            Type: "Essay",
          },
        },
        {
          title: "Lab 2: linked lists",
          values: {
            Class: "Data Structures",
            "Due date": "-1d",
            Status: "In progress",
            Type: "Lab report",
          },
        },
        {
          title: "Read chapters 4–5",
          values: {
            Class: "Intro to Psychology",
            "Due date": "+1d",
            Status: "Not started",
            Type: "Reading",
          },
        },
        {
          title: "Midterm exam",
          values: {
            Class: "Linear Algebra",
            "Due date": "+16d",
            Status: "Not started",
            Type: "Exam",
          },
        },
        {
          title: "Argument outline",
          values: { Class: "Academic Writing", "Due date": "-6d", Status: "Graded", Type: "Essay" },
        },
        {
          title: "Group presentation: hash maps",
          values: {
            Class: "Data Structures",
            "Due date": "+12d",
            Status: "Not started",
            Type: "Presentation",
          },
        },
      ],
      pages: [
        {
          title: "New assignment",
          icon: "📝",
          values: { Status: "Not started" },
          body: [
            callout("Paste the brief here so everything is in one place.", "📌", "blue"),
            h(3, "Requirements"),
            todo("Word count or page limit"),
            todo("Referencing style"),
            h(3, "Plan"),
            todo("Research"),
            todo("First draft"),
            todo("Proofread and submit"),
            h(3, "Sources"),
            bullet(""),
          ],
        },
      ],
    },
    {
      key: "classes",
      title: "Classes",
      emoji: "🏫",
      titleName: "Class",
      properties: [
        { name: "Code", type: "text" },
        text("Lecturer"),
        text("Room"),
        multi("Days", [
          ["Mon", "blue"],
          ["Tue", "green"],
          ["Wed", "purple"],
          ["Thu", "orange"],
          ["Fri", "pink"],
        ]),
        text("Time"),
        select("Term", [
          ["Autumn 2026", "orange"],
          ["Spring 2027", "green"],
        ]),
      ],
      views: [
        {
          name: "My Classes",
          layout: "gallery",
          icon: "School",
          properties: ["Code", "Days", "Time", "Room", "Lecturer"],
          options: { cardPreview: "none", cardSize: "medium" },
        },
        {
          name: "Weekly Schedule",
          layout: "board",
          icon: "CalendarDays",
          group: { property: "Days" },
          properties: ["Time", "Room"],
          options: { hideEmptyGroups: true },
        },
        { name: "All Classes", layout: "table", icon: "List" },
      ],
      rows: [
        {
          title: "Linear Algebra",
          icon: "📐",
          values: {
            Code: "MATH 201",
            Lecturer: "Dr. Amara Okoye",
            Room: "Maths 1.14",
            Days: "Mon, Wed",
            Time: "09:00–10:30",
            Term: "Autumn 2026",
          },
          body: [
            h(2, "Key dates"),
            bullet("Midterm: week 7"),
            bullet("Final exam: January"),
            h(2, "Lecture notes"),
            p("Add a page per week."),
          ],
        },
        {
          title: "Intro to Psychology",
          icon: "🧠",
          values: {
            Code: "PSY 101",
            Lecturer: "Prof. Daniel Marsh",
            Room: "Lecture Theatre B",
            Days: "Tue, Thu",
            Time: "11:00–12:00",
            Term: "Autumn 2026",
          },
        },
        {
          title: "Data Structures",
          icon: "💻",
          values: {
            Code: "CS 210",
            Lecturer: "Dr. Mei Lin",
            Room: "Computing Lab 3",
            Days: "Mon, Wed, Fri",
            Time: "14:00–15:00",
            Term: "Autumn 2026",
          },
        },
        {
          title: "Academic Writing",
          icon: "✍️",
          values: {
            Code: "ENG 150",
            Lecturer: "Sarah Quinn",
            Room: "Library Seminar 2",
            Days: "Fri",
            Time: "10:00–12:00",
            Term: "Autumn 2026",
          },
        },
      ],
      pages: [
        {
          title: "New class",
          icon: "🏫",
          body: [
            h(2, "Overview"),
            p("What the course covers and how it is assessed."),
            h(2, "Key dates"),
            bullet(""),
            h(2, "Lecture notes"),
            p(""),
            h(2, "Resources"),
            bullet("Reading list, slides and past papers"),
          ],
        },
      ],
    },
  ],
  features: [
    feature("priority", "Priority", "Flag", "High, Medium and Low priority labels.", {
      on: true,
      properties: [
        select("Priority", [
          ["High", "red"],
          ["Medium", "yellow"],
          ["Low", "green"],
        ]),
      ],
      samples: { Priority: ["High", "Medium", "High", "Low", "High", "Low", "Medium"] },
    }),
    feature("past-due", "Past due", "AlarmClock", "Flags work that is late and not handed in.", {
      on: true,
      properties: [pastDue("Due date", ["Submitted", "Graded"])],
    }),
    feature("grade", "Grade", "Award", "Marks for each assignment, averaged per class.", {
      properties: [percent("Grade"), percent("Weight")],
      samples: {
        Grade: [null, null, null, null, null, "72%"],
        Weight: ["10%", "25%", "15%", "0%", "40%", "10%", "20%"],
      },
    }),
    feature("class-grade", "Class average", "Sigma", "Each class's average grade.", {
      source: "classes",
      requires: ["grade"],
      properties: [
        rollup("Average grade", "Assignments", "Grade", "average", {
          numberFormat: "percent",
          precision: 0,
        }),
      ],
    }),
    feature("notes", "Notes", "AlignLeft", "Quick notes on each assignment.", {
      properties: [text("Notes")],
      samples: {
        Notes: [
          "Questions 4 and 7 are the hard ones.",
          "Use at least three peer-reviewed sources.",
          "Ask about the edge case in office hours.",
        ],
      },
    }),
    feature("files", "Attach file", "Paperclip", "Briefs, drafts and submissions.", {
      properties: [files("Files")],
    }),
    feature("course-page", "Course page", "Link", "A link to each class's course page.", {
      on: true,
      source: "classes",
      properties: [url("Course page")],
      samples: {
        "Course page": [
          "https://example.edu/courses/math201",
          "https://example.edu/courses/psy101",
          "https://example.edu/courses/cs210",
          "https://example.edu/courses/eng150",
        ],
      },
    }),
    feature("credits", "Credits", "Hash", "Credits for each class.", {
      source: "classes",
      properties: [number("Credits")],
      samples: { Credits: ["15", "15", "20", "10"] },
    }),
    feature("office-hours", "Office hours", "Clock", "When each lecturer is around.", {
      source: "classes",
      properties: [text("Office hours")],
      samples: {
        "Office hours": ["Wed 13:00–14:00", "Thu 14:00–15:00", "Fri 11:00–12:00", "By appointment"],
      },
    }),
    feature("syllabus", "Syllabus", "FileText", "The syllabus for each class.", {
      source: "classes",
      properties: [files("Syllabus")],
    }),
  ],
};

export const SCHOOL_TEMPLATES: DatabaseTemplate[] = [classes];
