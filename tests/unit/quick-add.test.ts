import {
  type QuickAddContext,
  parseQuickAdd,
  quickAddValues,
  readWhen,
} from "@/database/quick-add/parse";
import { describe, expect, it } from "vitest";

// Wednesday 11 November 2026, 10:00 local time.
const now = new Date(2026, 10, 11, 10, 0);

const day = (m: number, d: number, hh = 0, mm = 0, y = 2026) =>
  new Date(Date.UTC(y, m - 1, d, hh, mm)).toISOString();

const properties: QuickAddContext["properties"] = [
  { id: "t", name: "Name", type: "title", config: {}, sortIndex: 0 },
  { id: "due", name: "Due", type: "date", config: {}, sortIndex: 1 },
  { id: "who", name: "Assignee", type: "person", config: { limit: "multiple" }, sortIndex: 2 },
  {
    id: "st",
    name: "Status",
    type: "status",
    config: {},
    sortIndex: 3,
    options: [
      { id: "s-todo", name: "Not started", color: "gray" },
      { id: "s-doing", name: "In progress", color: "blue" },
      { id: "s-done", name: "Done", color: "green" },
    ],
  },
  {
    id: "pri",
    name: "Priority",
    type: "select",
    config: {},
    sortIndex: 4,
    options: [
      { id: "p-high", name: "High", color: "red" },
      { id: "p-low", name: "Low", color: "gray" },
    ],
  },
  {
    id: "tags",
    name: "Tags",
    type: "multi_select",
    config: {},
    sortIndex: 5,
    options: [
      { id: "t-design", name: "Design", color: "purple" },
      { id: "t-bug", name: "Bug", color: "red" },
      { id: "t-high", name: "High", color: "orange" },
    ],
  },
];

const members = [
  { id: "u-ada", name: "Ada Lovelace" },
  { id: "u-mark", name: "Mark" },
  { id: "u-kit", name: "Kit" },
  { id: "u-me", name: "Thomas" },
];

const ctx: QuickAddContext = { properties, members, meId: "u-me", now, order: "dmy" };

const read = (text: string, extra: Partial<QuickAddContext> = {}, ignored: string[] = []) =>
  parseQuickAdd(text, { ...ctx, ...extra }, { ignored });

type Row = [text: string, title: string, values: Record<string, unknown>];

const date = (m: number, d: number, hh?: number, mm = 0) =>
  hh === undefined ? { start: day(m, d) } : { start: day(m, d, hh, mm), hasTime: true };

describe("quick add: what is recognised", () => {
  const cases: Row[] = [
    // Dates at the end.
    ["Call supplier tomorrow", "Call supplier", { due: date(11, 12) }],
    ["Call supplier tmr", "Call supplier", { due: date(11, 12) }],
    ["Things to do today", "Things to do", { due: date(11, 11) }],
    ["Review contract fri", "Review contract", { due: date(11, 13) }],
    ["Review contract friday", "Review contract", { due: date(11, 13) }],
    ["Review contract fri 3pm", "Review contract", { due: date(11, 13, 15) }],
    ["Review contract friday at 3:30pm", "Review contract", { due: date(11, 13, 15, 30) }],
    ["Review contract tomorrow at 9", "Review contract", { due: date(11, 12, 9) }],
    ["Review contract tomorrow at 3", "Review contract", { due: date(11, 12, 15) }],
    ["Standup 9am", "Standup", { due: date(11, 11, 9) }],
    ["Standup at 10:30", "Standup", { due: date(11, 11, 10, 30) }],
    ["Ship it next tuesday", "Ship it", { due: date(11, 17) }],
    ["Ship it in 2 weeks", "Ship it", { due: date(11, 25) }],
    ["Renew passport dec 3", "Renew passport", { due: date(12, 3) }],
    ["Renew passport 3 december", "Renew passport", { due: date(12, 3) }],
    ["Renew passport 03/12/2026", "Renew passport", { due: date(12, 3) }],
    ["Tax return due by next month", "Tax return", { due: { start: day(12, 1) } }],
    ["Submit report by friday", "Submit report", { due: date(11, 13) }],
    ["Submit report due fri", "Submit report", { due: date(11, 13) }],
    ["Notes from yesterday", "Notes", { due: date(11, 10) }],
    ["Prep for monday", "Prep", { due: date(11, 16) }],
    ["Dinner on sat", "Dinner", { due: date(11, 14) }],
    ["Call supplier tomorrow.", "Call supplier", { due: date(11, 12) }],
    ["Call supplier, tomorrow", "Call supplier", { due: date(11, 12) }],
    // People, marked.
    ["Review contract @ada", "Review contract", { who: ["u-ada"] }],
    ["Review contract @Ada Lovelace", "Review contract", { who: ["u-ada"] }],
    ["Review contract @lovelace", "Review contract", { who: ["u-ada"] }],
    ["Review contract @ad", "Review contract", { who: ["u-ada"] }],
    ["Review contract @me", "Review contract", { who: ["u-me"] }],
    ["Ask @kit about the budget", "Ask about the budget", { who: ["u-kit"] }],
    ["Pair @ada @kit", "Pair", { who: ["u-ada", "u-kit"] }],
    // Options, marked or named.
    ["Fix login !high", "Fix login", { pri: "p-high" }],
    ["Fix login #bug", "Fix login", { tags: ["t-bug"] }],
    ["Fix login #bug #design", "Fix login", { tags: ["t-bug", "t-design"] }],
    ["Fix login #high", "Fix login", { tags: ["t-high"] }],
    ["Fix login !in progress", "Fix login", { st: "s-doing" }],
    ["Fix login priority high", "Fix login", { pri: "p-high" }],
    ["Fix login priority: high", "Fix login", { pri: "p-high" }],
    ["Fix login status in progress", "Fix login", { st: "s-doing" }],
    // All together, in any order at the end.
    [
      "Review contract fri 3pm @ada !high",
      "Review contract",
      { due: date(11, 13, 15), who: ["u-ada"], pri: "p-high" },
    ],
    ["Review contract @ada fri 3pm", "Review contract", { due: date(11, 13, 15), who: ["u-ada"] }],
    // An unknown marked word stays, and does not hide a date before it.
    ["Fix login tomorrow #123", "Fix login #123", { due: date(11, 12) }],
  ];

  it.each(cases)("%s", (text, title, values) => {
    const result = read(text);
    expect(result.title).toBe(title);
    expect(quickAddValues(result.pieces, {}, properties)).toEqual(values);
  });
});

describe("quick add: what stays a title", () => {
  const titles = [
    "May budget review",
    "Budget review may",
    "Mark as done",
    "Call Mark",
    "Friday report",
    "Friday",
    "Tomorrow",
    "@ada",
    "Do it now",
    "Gift for tom",
    "Gift for frida",
    "Enjoy the sun",
    "I sat",
    "Goals for next year",
    "Plan next month",
    "Chapter 12",
    "Tax return 2024",
    "Room 3/4",
    "Version 2.0",
    "Read 1984",
    "Email ada@example.com",
    "Fix #123",
    "Fix login !urgent",
    "Fix login #wontfix",
    "Gate 10:30",
    "Call at 3",
    "Done",
    "Set priority list",
    "Ship v2 high",
    "Mark done",
    "Call Ada",
  ];
  it.each(titles)("%s", (text) => {
    const result = read(text);
    expect(result.pieces).toEqual([]);
    expect(result.title).toBe(text);
  });

  it("never reads several lines (a paste)", () => {
    expect(read("Call supplier tomorrow\nand more").pieces).toEqual([]);
  });

  it("never fills a property the database does not have", () => {
    const bare: QuickAddContext["properties"] = [
      { id: "t", name: "Name", type: "title", config: {} },
    ];
    const result = read("Call supplier tomorrow @ada !high", { properties: bare });
    expect(result.pieces).toEqual([]);
    expect(result.title).toBe("Call supplier tomorrow @ada !high");
  });

  it("takes one value for a single choice: the first marked one", () => {
    const result = read("Fix login !high !low");
    expect(quickAddValues(result.pieces, {}, properties)).toEqual({ pri: "p-high" });
    expect(result.title).toBe("Fix login !low");
  });

  it("only ever recognises one date, the last one", () => {
    const result = read("Move friday meeting to monday");
    expect(quickAddValues(result.pieces, {}, properties)).toEqual({ due: date(11, 16) });
    expect(result.title).toBe("Move friday meeting to");
  });
});

describe("quick add: the view's date property", () => {
  const withStart: QuickAddContext["properties"] = [
    ...properties,
    { id: "start", name: "Start", type: "date", config: {}, sortIndex: 9 },
  ];
  it("uses the date the view lays rows out by", () => {
    const result = read("Kickoff tomorrow", { properties: withStart, dateProperty: "start" });
    expect(result.pieces[0]?.propertyId).toBe("start");
  });
  it("falls back to the first date property", () => {
    const result = read("Kickoff tomorrow", { properties: withStart, dateProperty: "nope" });
    expect(result.pieces[0]?.propertyId).toBe("due");
  });
});

describe("quick add: turning pieces back into text", () => {
  it("a dismissed piece stays text, by its words", () => {
    const first = read("Call supplier fri @ada");
    const person = first.pieces.find((p) => p.kind === "person")!;
    const again = read("Call supplier fri @ada", {}, [person.key]);
    expect(again.title).toBe("Call supplier @ada");
    expect(again.pieces.map((p) => p.kind)).toEqual(["date"]);
  });

  it("a dismissed date stays text when a time is typed after it", () => {
    const first = read("Call supplier fri");
    const dateKey = first.pieces[0]!.key;
    const again = read("Call supplier fri 3pm", {}, [dateKey]);
    expect(again.pieces).toEqual([]);
    expect(again.title).toBe("Call supplier fri 3pm");
  });

  it("gives each piece its source range and a label", () => {
    const text = "Review contract fri 3pm @ada !high";
    const { pieces } = read(text);
    expect(pieces.map((p) => [text.slice(p.start, p.end), p.label, p.propertyName])).toEqual([
      ["fri 3pm", "Fri 3 PM", "Due"],
      ["@ada", "Ada Lovelace", "Assignee"],
      ["!high", "High", "Priority"],
    ]);
  });
});

describe("quick add: people ranking", () => {
  it("prefers the person this property names most", () => {
    const two = [
      { id: "a1", name: "Sam Lee" },
      { id: "a2", name: "Sam Ortiz" },
    ];
    const result = read("Call @sam", { members: two, personValues: [["a2"], ["a2"]] });
    expect(quickAddValues(result.pieces, {}, properties)).toEqual({ who: ["a2"] });
  });
});

describe("quick add: values over the view's defaults", () => {
  it("adds people and tags to what the filter or group gave, and replaces single values", () => {
    const { pieces } = read("Fix login @ada #bug !high");
    expect(
      quickAddValues(pieces, { who: ["u-kit"], tags: ["t-design"], pri: "p-low" }, properties),
    ).toEqual({ who: ["u-kit", "u-ada"], tags: ["t-design", "t-bug"], pri: "p-high" });
  });

  it("a single-person property keeps only the named person", () => {
    const single = properties.map((p) =>
      p.id === "who" ? { ...p, config: { limit: "single" } } : p,
    );
    const { pieces } = read("Fix login @ada", { properties: single });
    expect(quickAddValues(pieces, { who: ["u-kit"] }, single)).toEqual({ who: ["u-ada"] });
  });
});

describe("readWhen", () => {
  const opts = { now, order: "dmy" as const, anchored: false, firm: false };
  it("reads a time alone only with am/pm or after at", () => {
    expect(readWhen("3pm", opts)?.time).toEqual({ hh: 15, mm: 0 });
    expect(readWhen("10:30", opts)).toBeNull();
    expect(readWhen("at 10:30", opts)?.time).toEqual({ hh: 10, mm: 30 });
  });
  it("reads ambiguous abbreviations only after a lead-in", () => {
    expect(readWhen("sun", opts)).toBeNull();
    expect(readWhen("sun", { ...opts, anchored: true })).not.toBeNull();
    expect(readWhen("sun 3pm", opts)).not.toBeNull();
  });
});
