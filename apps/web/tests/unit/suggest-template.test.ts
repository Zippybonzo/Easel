import { BUILT_IN_TEMPLATES } from "@/templates";
import { SUGGESTED_TEMPLATES, suggestTemplate } from "@/templates/suggest";
import { describe, expect, it } from "vitest";

const id = (title: string, workspace?: { id: string; title: string }[]) =>
  suggestTemplate(title, workspace)?.id ?? null;

describe("suggestTemplate", () => {
  it("knows every built-in template by its current name and emoji", () => {
    expect(SUGGESTED_TEMPLATES).toEqual(
      BUILT_IN_TEMPLATES.map(({ id, name, emoji }) => ({ id, name, emoji })),
    );
  });

  it("offers the built-in template a title asks for", () => {
    expect(id("Weekly team meeting")).toBe("meeting-notes");
    expect(id("Standup 13 Nov")).toBe("meeting-notes");
    expect(id("Sprint 12 retro")).toBe("retrospective");
    expect(id("1:1 with Ada")).toBe("one-on-one");
    expect(id("Ada / Thomas one-on-one")).toBe("one-on-one");
    expect(id("My week")).toBe("weekly-plan");
    expect(id("2027 roadmap")).toBe("roadmap");
    expect(id("Search redesign spec")).toBe("design-spec");
    expect(id("Reading list")).toBe("reading-list");
    expect(id("Bug triage")).toBe("bug-tracker");
  });

  it("prefers the more particular kind of meeting", () => {
    expect(id("Weekly 1:1 sync")).toBe("one-on-one");
    expect(id("Weekly sync")).toBe("meeting-notes");
  });

  it("stays quiet when the title says nothing a template covers", () => {
    expect(id("")).toBeNull();
    expect(id("Untitled")).toBeNull();
    expect(id("Holiday in Lisbon")).toBeNull();
    expect(id("Respecting deadlines")).toBeNull();
  });

  it("names the template for the chip", () => {
    expect(suggestTemplate("Team meeting")).toEqual({
      kind: "page",
      id: "meeting-notes",
      name: "Meeting notes",
      emoji: "📝",
    });
  });

  it("puts the workspace's own template first when the title repeats its name", () => {
    const own = [
      { id: "t1", title: "Review" },
      { id: "t2", title: "Design review" },
      { id: "t3", title: "Weekly sync" },
    ];
    expect(id("Design review – Nov 13", own)).toBe("t2");
    expect(id("Weekly sync 14", own)).toBe("t3");
    expect(id("Code review", own)).toBe("t1");
    expect(id("Team meeting", own)).toBe("meeting-notes");
    expect(suggestTemplate("Design review", own)).toMatchObject({
      kind: "workspace",
      name: "Design review",
    });
  });
});
