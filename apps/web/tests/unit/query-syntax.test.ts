import {
  type SyntaxContext,
  applyOperators,
  commandQuery,
  filterLabel,
  openOperator,
  openWord,
  readOperator,
  resolveOperator,
  suggestKeys,
  suggestValues,
  tokenize,
} from "@/ui/search/query-syntax";
import { EMPTY_SEARCH } from "@/ui/search/search-params";
import { describe, expect, it } from "vitest";

const ctx: SyntaxContext = {
  me: "U-me",
  members: [
    { id: "U-me", name: "Thomas", username: "zippy" },
    { id: "U-ada", name: "Ada Lovelace", username: "ada" },
    { id: "U-adam", name: "Adam Smith", username: "adam" },
  ],
  teamspaces: [
    { id: "T-gen", name: "General" },
    { id: "T-pd", name: "Product design" },
    { id: "T-prod", name: "Product" },
  ],
  currentPage: { id: "P-here", title: "Roadmap" },
};

const apply = (text: string, filters = EMPTY_SEARCH) => applyOperators(text, filters, ctx);

describe("tokenize", () => {
  it("splits on spaces, keeps quoted stretches together and marks the open last token", () => {
    expect(tokenize('a in:"Product design" b ').map((t) => [t.raw, t.open])).toEqual([
      ["a", false],
      ['in:"Product design"', false],
      ["b", false],
    ]);
    expect(tokenize("a by:ad").at(-1)).toMatchObject({ raw: "by:ad", open: true, start: 2 });
  });
});

describe("readOperator", () => {
  it("knows the keys and their aliases, and @name", () => {
    expect(readOperator("in:general")).toEqual({ key: "in", value: "general" });
    expect(readOperator("TYPE:db")).toEqual({ key: "type", value: "db" });
    expect(readOperator("edited-by:ada")).toEqual({ key: "editor", value: "ada" });
    expect(readOperator("@ada")).toEqual({ key: "by", value: "ada" });
    expect(readOperator('in:"Product design"')).toEqual({ key: "in", value: "Product design" });
  });

  it("leaves ordinary words and unknown keys alone", () => {
    expect(readOperator("roadmap")).toBeNull();
    expect(readOperator("http://x")).toBeNull();
    expect(readOperator(":x")).toBeNull();
  });
});

describe("applyOperators", () => {
  it("turns finished tokens into filters and keeps the words", () => {
    const parsed = apply("roadmap in:general by:me type:database edited:week is:fav ");
    expect(parsed.text).toBe("roadmap ");
    expect(parsed.filters).toMatchObject({
      teamspaceId: "T-gen",
      createdBy: "U-me",
      type: "database",
      edited: "week",
      favorites: true,
    });
    expect(parsed.applied).toEqual(["where", "createdBy", "type", "edited", "favorites"]);
  });

  it("leaves the token being typed for suggestions", () => {
    const parsed = apply("roadmap in:gen");
    expect(parsed.text).toBe("roadmap in:gen");
    expect(parsed.applied).toEqual([]);
  });

  it("resolves a unique prefix, a slug or a quoted name; keeps ambiguous or unknown tokens", () => {
    expect(apply("in:gen x").filters.teamspaceId).toBe("T-gen");
    expect(apply("in:product-design x").filters.teamspaceId).toBe("T-pd");
    expect(apply('in:"Product design" x').filters.teamspaceId).toBe("T-pd");
    // "product" names exactly one teamspace, even though another starts with it.
    expect(apply("in:product x").filters.teamspaceId).toBe("T-prod");
    expect(apply("by:ad x")).toMatchObject({ text: "by:ad x", applied: [] });
    expect(apply("in:nowhere x")).toMatchObject({ text: "in:nowhere x", applied: [] });
  });

  it("knows the special places and who is me", () => {
    expect(apply("in:private ").filters).toMatchObject({ private: true, teamspaceId: "" });
    expect(apply("in:here ").filters).toMatchObject({ within: "P-here" });
    expect(apply("in:title ").filters).toMatchObject({ titleOnly: true });
    expect(apply("by:me editor:ada ").filters).toMatchObject({
      createdBy: "U-me",
      editedBy: "U-ada",
    });
    expect(apply("@adam ").filters.createdBy).toBe("U-adam");
  });

  it("replaces the place rather than stacking two", () => {
    const first = apply("in:general ").filters;
    expect(apply("in:private ", first).filters).toMatchObject({
      teamspaceId: "",
      private: true,
    });
  });

  it("reads dates and ranges", () => {
    expect(apply("edited:2026-10-01..2026-10-31 ").filters).toMatchObject({
      edited: "custom",
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(apply("after:2026-10-01 before:2026-11-01 ").filters).toMatchObject({
      edited: "custom",
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(apply("edited:today ").filters.edited).toBe("today");
    expect(apply("edited:2026-13-99x ").applied).toEqual([]);
  });

  it("sets the sort, and leaves command mode alone", () => {
    expect(apply("sort:edited ").filters.sort).toBe("edited");
    expect(apply("sort:new ").filters.sort).toBe("created");
    expect(apply(">in:general ")).toMatchObject({ text: ">in:general ", applied: [] });
  });
});

describe("suggestions", () => {
  it("offers every value for a bare key, me first for people", () => {
    expect(suggestValues("by", "", ctx).map((s) => s.label)).toEqual([
      "Me (Thomas)",
      "Ada Lovelace",
      "Adam Smith",
    ]);
    expect(suggestValues("type", "", ctx).map((s) => s.id)).toEqual([
      "type:page",
      "type:row",
      "type:database",
      "type:base",
    ]);
  });

  it("narrows by prefix, exact first, then words inside", () => {
    expect(suggestValues("by", "ada", ctx).map((s) => s.personId)).toEqual(["U-ada", "U-adam"]);
    expect(suggestValues("in", "prod", ctx).map((s) => s.label)).toEqual([
      "Product design",
      "Product",
    ]);
    expect(suggestValues("in", "design", ctx).map((s) => s.label)).toEqual(["Product design"]);
    expect(suggestValues("in", "road", ctx).map((s) => s.id)).toEqual(["in:here"]);
  });

  it("resolves only what names one thing", () => {
    expect(resolveOperator("type", "tables", ctx)?.id).toBe("type:database");
    expect(resolveOperator("by", "ad", ctx)).toBeNull();
    expect(resolveOperator("by", "", ctx)).toBeNull();
  });

  it("finds the open operator or word at the end", () => {
    expect(openOperator("plan in:gen")).toEqual({ key: "in", value: "gen", start: 5 });
    expect(openOperator("plan in:gen ")).toBeNull();
    expect(openOperator("@")).toEqual({ key: "by", value: "", start: 0 });
    expect(openWord("plan ty")).toEqual({ word: "ty", start: 5 });
    expect(suggestKeys("ty").map((s) => s.complete)).toEqual(["type:"]);
    expect(suggestKeys("e").map((s) => s.complete)).toEqual([]);
    expect(suggestKeys("ed").map((s) => s.complete)).toEqual(["editor:", "edited:"]);
  });

  it("reads command mode", () => {
    expect(commandQuery("> dark")).toBe("dark");
    expect(commandQuery("dark")).toBeNull();
  });
});

describe("filterLabel", () => {
  const names = {
    me: "U-me",
    teamspace: (id: string) => ctx.teamspaces.find((t) => t.id === id)?.name,
    person: (id: string) => ctx.members.find((m) => m.id === id)?.name,
    page: () => "Roadmap",
  };
  it("names each set filter briefly", () => {
    const f = apply("in:general by:me editor:ada edited:2026-10-01.. type:row ").filters;
    expect(filterLabel(f, "where", names)).toBe("General");
    expect(filterLabel(f, "createdBy", names)).toBe("Created by me");
    expect(filterLabel(f, "editedBy", names)).toBe("Edited by Ada Lovelace");
    expect(filterLabel(f, "edited", names)).toBe("Edited since 2026-10-01");
    expect(filterLabel(f, "type", names)).toBe("Rows");
    expect(filterLabel(apply("in:here ").filters, "where", names)).toBe("Inside Roadmap");
  });
});
