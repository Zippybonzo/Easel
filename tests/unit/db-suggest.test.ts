import {
  fittingType,
  localeCurrency,
  newViewNote,
  rankPeople,
  suggestFilterProperty,
  suggestPropertyType,
  suggestSort,
  typedNumberFormat,
} from "@/database/ui/suggest";
import { describe, expect, it } from "vitest";

const props = [
  { id: "t", type: "title", name: "Name" },
  { id: "txt", type: "text", name: "Notes" },
  { id: "pri", type: "select", name: "Priority" },
  { id: "st", type: "status", name: "Status" },
  { id: "who", type: "person", name: "Assignee" },
  { id: "due", type: "date", name: "Due date" },
  { id: "made", type: "created_time", name: "Created" },
] as const;
const all = [...props];

describe("suggested filter property", () => {
  it("prefers the property the view is grouped by", () => {
    expect(suggestFilterProperty(all, { group: { propertyId: "who" }, sorts: [] })?.id).toBe("who");
  });

  it("then a choice the view is sorted by", () => {
    expect(suggestFilterProperty(all, { sorts: [{ property: "pri", direction: "asc" }] })?.id).toBe(
      "pri",
    );
    expect(suggestFilterProperty(all, { sorts: [{ property: "due", direction: "asc" }] })?.id).toBe(
      "due",
    );
    // Sorting by the title is not a hint: status still comes first.
    expect(suggestFilterProperty(all, { sorts: [{ property: "t", direction: "asc" }] })?.id).toBe(
      "st",
    );
  });

  it("then status, select, person, in that order, skipping ones already filtered", () => {
    expect(suggestFilterProperty(all, null)?.id).toBe("st");
    expect(
      suggestFilterProperty(all, {
        sorts: [],
        filter: { op: "and", conditions: [{ property: "st", operator: "is", value: "" }] },
      })?.id,
    ).toBe("pri");
  });

  it("has nothing to suggest for a database of text", () => {
    expect(suggestFilterProperty([props[0], props[1]], null)).toBeUndefined();
  });
});

describe("suggested sort", () => {
  it("sorts by the soonest date first", () => {
    expect(suggestSort(all, [])).toEqual({ property: "due", direction: "asc" });
  });

  it("moves on to priority, then newest first", () => {
    expect(suggestSort(all, [{ property: "due", direction: "asc" }])).toEqual({
      property: "pri",
      direction: "asc",
    });
    expect(
      suggestSort(all, [
        { property: "due", direction: "asc" },
        { property: "pri", direction: "asc" },
      ]),
    ).toEqual({ property: "made", direction: "desc" });
  });

  it("falls back to the title, then anything left", () => {
    expect(suggestSort([props[0], props[1]], [])).toEqual({ property: "t", direction: "asc" });
    expect(suggestSort([props[0], props[1]], [{ property: "t", direction: "asc" }])).toEqual({
      property: "txt",
      direction: "asc",
    });
    expect(suggestSort([props[0]], [{ property: "t", direction: "asc" }])).toBeNull();
  });
});

describe("new view note", () => {
  const view = (layout: string, extra: Record<string, unknown> = {}) =>
    ({ layout, sorts: [], options: {}, group: null, filter: null, ...extra }) as any;

  it("names what the layout picked for itself", () => {
    expect(newViewNote(view("board", { group: { propertyId: "st" } }), all)).toBe(
      "Grouped by Status",
    );
    expect(newViewNote(view("calendar", { options: { dateProperty: "due" } }), all)).toBe(
      "Dates from Due date",
    );
    expect(newViewNote(view("chart", { options: { xAxis: { propertyId: "pri" } } }), all)).toBe(
      "Counting pages by Priority",
    );
    expect(
      newViewNote(view("feed", { sorts: [{ property: "made", direction: "desc" }] }), all),
    ).toBe("Newest pages first");
  });

  it("says nothing when nothing was picked", () => {
    expect(newViewNote(view("board"), all)).toBeNull();
    expect(newViewNote(view("table"), all)).toBeNull();
    expect(newViewNote(view("calendar", { options: { dateProperty: "gone" } }), all)).toBeNull();
  });
});

describe("property type from its name", () => {
  const type = (name: string, locale = "en-GB") => suggestPropertyType(name, locale);

  it("uses the names the templates use", () => {
    expect(type("Owner")).toEqual({ type: "person" });
    expect(type("assignee")).toEqual({ type: "person" });
    expect(type("Budget")).toEqual({ type: "number", config: { format: "currency_gbp" } });
    expect(type("Price", "en-US")).toEqual({ type: "number", config: { format: "currency_usd" } });
    expect(type("Cost", "de-DE")).toEqual({ type: "number", config: { format: "currency_eur" } });
    expect(type("Progress")).toEqual({ type: "number", config: { format: "percent" } });
    expect(type("Website")).toEqual({ type: "url" });
    expect(type("URL")).toEqual({ type: "url" });
    expect(type("Email")).toEqual({ type: "email" });
    expect(type("Phone")).toEqual({ type: "phone" });
    expect(type("Due")).toEqual({ type: "date" });
    expect(type("Deadline")).toEqual({ type: "date" });
    expect(type("Date")).toEqual({ type: "date" });
    expect(type("Due date")).toEqual({ type: "date" });
    expect(type("Tags")).toEqual({ type: "multi_select" });
    expect(type("Status")).toEqual({ type: "status" });
    expect(type("Done")).toEqual({ type: "checkbox" });
    expect(type("Priority")).toEqual({ type: "select" });
    expect(type("Files")).toEqual({ type: "files" });
  });

  it("reads questions as checkboxes, before anything else", () => {
    expect(type("Shipped?")).toEqual({ type: "checkbox" });
    expect(type("Email sent?")).toEqual({ type: "checkbox" });
    expect(type("Is billable")).toEqual({ type: "checkbox" });
  });

  it("then giveaway words", () => {
    expect(type("Launch date")).toEqual({ type: "date" });
    expect(type("Shipped on")).toEqual({ type: "date" });
    expect(type("Owner email")).toEqual({ type: "email" });
    expect(type("Support phone number")).toEqual({ type: "phone" });
    expect(type("Price per seat")).toEqual({ type: "number", config: { format: "currency_gbp" } });
    expect(type("Total cost")).toEqual({ type: "number", config: { format: "currency_gbp" } });
    expect(type("% complete")).toEqual({ type: "number", config: { format: "percent" } });
    expect(type("Project owner")).toEqual({ type: "person" });
    expect(type("Number of seats")).toEqual({ type: "number" });
    expect(type("Lead time (days)")).toEqual({ type: "number" });
    expect(type("Weekend plans")).toBeNull();
  });

  it("takes the currency a name spells out over the locale's", () => {
    expect(type("Price (USD)")).toEqual({ type: "number", config: { format: "currency_usd" } });
    expect(type("Budget €")).toEqual({ type: "number", config: { format: "currency_eur" } });
    expect(type("Cost in yen", "en-US")).toEqual({
      type: "number",
      config: { format: "currency_jpy" },
    });
  });

  it("says nothing for a name with no clue", () => {
    expect(type("")).toBeNull();
    expect(type("Mascot")).toBeNull();
  });
});

describe("locale money", () => {
  it("matches the region, pounds otherwise", () => {
    expect(localeCurrency("en-US")).toBe("currency_usd");
    expect(localeCurrency("fr-FR")).toBe("currency_eur");
    expect(localeCurrency("ja-JP")).toBe("currency_jpy");
    expect(localeCurrency("en-CA")).toBe("currency_cad");
    expect(localeCurrency("hi-IN")).toBe("currency_gbp");
  });
});

describe("number format from a typed value", () => {
  it("reads percent and currency symbols", () => {
    expect(typedNumberFormat("45%", "en-GB")).toBe("percent");
    expect(typedNumberFormat("12.5 %", "en-GB")).toBe("percent");
    expect(typedNumberFormat("£1,200", "en-US")).toBe("currency_gbp");
    expect(typedNumberFormat("3,50€", "en-GB")).toBe("currency_eur");
    expect(typedNumberFormat("¥500", "en-GB")).toBe("currency_jpy");
    expect(typedNumberFormat("$12", "en-US")).toBe("currency_usd");
    expect(typedNumberFormat("$12", "en-AU")).toBe("currency_aud");
  });

  it("leaves plain numbers alone", () => {
    expect(typedNumberFormat("45", "en-GB")).toBeNull();
    expect(typedNumberFormat("1,200.5", "en-GB")).toBeNull();
    expect(typedNumberFormat("$", "en-GB")).toBeNull();
  });
});

describe("type that fits a text column", () => {
  it("finds the type every value already is", () => {
    expect(fittingType(["2026-11-20", "2026-12-01", ""])).toEqual({ type: "date", count: 2 });
    expect(fittingType(["12", "3.5", "-4"])).toEqual({ type: "number", count: 3 });
    expect(fittingType(["45%", "10%"])).toEqual({ type: "number", format: "percent", count: 2 });
    expect(fittingType(["£12", "£3.50"])).toEqual({
      type: "number",
      format: "currency_gbp",
      count: 2,
    });
    expect(fittingType(["https://easel.app", "www.example.com"])).toEqual({
      type: "url",
      count: 2,
    });
    expect(fittingType(["ada@example.com", "grace@example.com"])).toEqual({
      type: "email",
      count: 2,
    });
    expect(fittingType(["yes", "no", "Yes"])).toEqual({ type: "checkbox", count: 3 });
  });

  it("offers nothing when one value would be lost", () => {
    expect(fittingType(["12", "twelve"])).toBeNull();
    // The import reader takes day-first dates the conversion cannot read.
    expect(fittingType(["30/09/2026"])).toBeNull();
    // "x" reads as a tick on import, but the conversion would clear it.
    expect(fittingType(["yes", "x", "no"])).toBeNull();
    expect(fittingType(["Ship the beta", "Write docs"])).toBeNull();
    expect(fittingType(["", "  "])).toBeNull();
  });
});

describe("person picker order", () => {
  const people = [
    { id: "a", name: "Ada" },
    { id: "b", name: "Bea" },
    { id: "c", name: "Cy" },
    { id: "d", name: "Di" },
  ];

  it("puts you first, then the regulars, then everyone else as they were", () => {
    const values = [["c"], ["c", "b"], ["c"], null, ["b"], "junk", ["c", "c"]];
    expect(rankPeople(people, "d", values).map((p) => p.id)).toEqual(["d", "c", "b", "a"]);
  });

  it("keeps the given order when nobody is used yet", () => {
    expect(rankPeople(people, null, []).map((p) => p.id)).toEqual(["a", "b", "c", "d"]);
    expect(rankPeople(people, "c", []).map((p) => p.id)).toEqual(["c", "a", "b", "d"]);
  });
});
