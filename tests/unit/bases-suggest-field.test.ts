import { suggestFieldType } from "@/bases/ui/suggest-field";
import { describe, expect, it } from "vitest";

describe("base field type from its name", () => {
  const type = (name: string, locale = "en-GB") => suggestFieldType(name, locale);

  it("maps the database suggestions onto field types", () => {
    expect(type("Owner")).toEqual({ type: "user", config: {} });
    expect(type("Due date")).toEqual({ type: "date", config: {} });
    expect(type("Status")).toEqual({ type: "single_select", config: {} });
    expect(type("Tags")).toEqual({ type: "multi_select", config: {} });
    expect(type("Done?")).toEqual({ type: "checkbox", config: {} });
    expect(type("Attachments")).toEqual({ type: "attachment", config: {} });
    expect(type("Website")).toEqual({ type: "url", config: {} });
    expect(type("Progress")).toEqual({ type: "percent", config: {} });
  });

  it("gives money fields the locale's symbol", () => {
    expect(type("Budget")).toEqual({ type: "currency", config: { symbol: "£" } });
    expect(type("Price", "en-US")).toEqual({
      type: "currency",
      config: { symbol: "$" },
    });
    expect(type("Cost (EUR)")).toEqual({ type: "currency", config: { symbol: "€" } });
  });

  it("says nothing it cannot map", () => {
    expect(type("Mascot")).toBeNull();
    expect(type("Address")).toBeNull();
  });
});
