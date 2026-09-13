import {
  evaluateConditional,
  questionIdsIn,
  resolveNext,
  splitSections,
  visitedSections,
} from "@/forms/sections";
import { describe, expect, it } from "vitest";

const question = (id: string, propertyId: string) => ({
  id,
  type: "question",
  props: { propertyId, required: true },
  content: [{ type: "text", text: id, styles: {} }],
  children: [],
});

const section = (id: string, title: string, routing?: unknown) => ({
  id,
  type: "section",
  props: { description: "", routing: routing ? JSON.stringify(routing) : "" },
  content: [{ type: "text", text: title, styles: {} }],
  children: [],
});

const refs = (pairs: [string, string][]) => pairs.map(([id, propertyId]) => ({ id, propertyId }));

const questions = refs([
  ["q1", "p1"],
  ["q2", "p2"],
  ["q3", "p3"],
]);

describe("splitSections", () => {
  it("treats a document without dividers as one section that submits", () => {
    const sections = splitSections([question("q1", "p1")]);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.blocks).toHaveLength(1);
    expect(sections[0]!.routing).toEqual({ rules: [], fallback: "submit" });
  });

  it("keeps blocks before the first divider as the opening section", () => {
    const sections = splitSections([
      question("q1", "p1"),
      section("s2", "Two"),
      question("q2", "p2"),
    ]);
    expect(sections.map((s) => s.id)).toEqual(["__start", "s2"]);
    expect(sections[1]!.title).toBe("Two");
    expect(sections[1]!.blocks.map((b: any) => b.id)).toEqual(["q2"]);
  });

  it("drops the empty opening section when the document starts with a divider", () => {
    const sections = splitSections([section("s1", "One"), question("q1", "p1")]);
    expect(sections.map((s) => s.id)).toEqual(["s1"]);
    expect(sections[0]!.blocks.map((b: any) => b.id)).toEqual(["q1"]);
  });

  it("reads routing off the divider that opens the section", () => {
    const sections = splitSections([
      section("s1", "One", {
        rules: [{ questionId: "q1", operator: "is", value: "no", target: "submit" }],
        fallback: "next",
      }),
      question("q1", "p1"),
      section("s2", "Two"),
      question("q2", "p2"),
    ]);
    expect(sections[0]!.routing.rules[0]!.target).toBe("submit");
    expect(sections[0]!.routing.fallback).toBe("next");
  });

  it("survives malformed routing json", () => {
    const sections = splitSections([
      { id: "s1", type: "section", props: { routing: "{not json" }, content: [] },
      question("q1", "p1"),
      section("s2", "Two"),
      question("q2", "p2"),
    ]);
    expect(sections[0]!.routing).toEqual({ rules: [], fallback: "next" });
  });
});

describe("resolveNext", () => {
  const document = [
    section("s1", "One"),
    question("q1", "p1"),
    section("s2", "Two"),
    question("q2", "p2"),
    section("s3", "Three"),
    question("q3", "p3"),
  ];
  const sections = splitSections(document);

  it("falls through to the following section by default", () => {
    expect(resolveNext(sections, 0, {}, questions)).toBe(1);
  });

  it("submits at the end of the form", () => {
    expect(resolveNext(sections, 2, {}, questions)).toBe("submit");
  });

  it("follows the first matching rule", () => {
    const routed = splitSections([
      section("s1", "One", {
        rules: [
          { questionId: "q1", operator: "is", value: "skip", target: "s3" },
          { questionId: "q1", operator: "is_not_empty", target: "submit" },
        ],
        fallback: "next",
      }),
      question("q1", "p1"),
      section("s2", "Two"),
      question("q2", "p2"),
      section("s3", "Three"),
      question("q3", "p3"),
    ]);
    expect(resolveNext(routed, 0, { p1: "skip" }, questions)).toBe(2);
    expect(resolveNext(routed, 0, { p1: "other" }, questions)).toBe("submit");
    expect(resolveNext(routed, 0, {}, questions)).toBe(1);
  });

  it("falls through when a rule targets a deleted section", () => {
    const routed = splitSections([
      section("s1", "One", {
        rules: [{ questionId: "q1", operator: "is_not_empty", target: "gone" }],
        fallback: "submit",
      }),
      question("q1", "p1"),
      section("s2", "Two"),
      question("q2", "p2"),
    ]);
    expect(resolveNext(routed, 0, { p1: "x" }, questions)).toBe(1);
  });
});

describe("visitedSections", () => {
  const sections = splitSections([
    section("sStart", "About you", {
      rules: [{ questionId: "q1", operator: "is", value: "solo", target: "sEnd" }],
      fallback: "next",
    }),
    question("q1", "p1"),
    section("sTeam", "Your team"),
    question("q2", "p2"),
    section("sEnd", "Anything else"),
    question("q3", "p3"),
  ]);

  it("skips a section the answers route past", () => {
    const path = visitedSections(sections, { p1: "solo" }, questions);
    expect(path).toEqual([0, 2]);
    expect([...questionIdsIn(sections, path)]).toEqual(["q1", "q3"]);
  });

  it("walks every section when nothing routes past one", () => {
    const path = visitedSections(sections, { p1: "team" }, questions);
    expect(path).toEqual([0, 1, 2]);
    expect([...questionIdsIn(sections, path)]).toEqual(["q1", "q2", "q3"]);
  });

  it("visits everything in a form with no dividers", () => {
    const flat = splitSections([question("q1", "p1"), question("q2", "p2")]);
    expect(visitedSections(flat, {}, questions)).toEqual([0]);
    expect([...questionIdsIn(flat, [0])]).toEqual(["q1", "q2"]);
  });

  it("stops rather than looping forever", () => {
    const looping = splitSections([
      section("sA", "A", { rules: [], fallback: "next" }),
      question("q1", "p1"),
      section("sB", "B", {
        rules: [{ questionId: "q1", operator: "is_not_empty", target: "sA" }],
        fallback: "submit",
      }),
      question("q2", "p2"),
    ]);
    expect(visitedSections(looping, { p1: "x" }, questions)).toEqual([0, 1]);
  });

  it("collects questions nested inside a section", () => {
    const nested = splitSections([
      section("sA", "A"),
      { id: "list", type: "bulletListItem", content: [], children: [question("q2", "p2")] },
    ]);
    expect([...questionIdsIn(nested, [0])]).toEqual(["q2"]);
  });
});

describe("evaluateConditional", () => {
  it("shows a question with no rules", () => {
    expect(evaluateConditional(null, {}, questions)).toBe(true);
  });

  it("matches a value inside a multi-select answer", () => {
    const conditional = {
      match: "all" as const,
      rules: [{ questionId: "q1", operator: "is", value: "a" }],
    };
    expect(evaluateConditional(conditional, { p1: ["a", "b"] }, questions)).toBe(true);
    expect(evaluateConditional(conditional, { p1: ["b"] }, questions)).toBe(false);
  });

  it("honours any versus all", () => {
    const rules = [
      { questionId: "q1", operator: "is", value: "a" },
      { questionId: "q1", operator: "is_not_empty" },
    ];
    expect(evaluateConditional({ match: "any", rules }, { p1: "z" }, questions)).toBe(true);
    expect(evaluateConditional({ match: "all", rules }, { p1: "z" }, questions)).toBe(false);
  });

  it("treats an empty array as unanswered", () => {
    const rules = [{ questionId: "q1", operator: "is_empty" }];
    expect(evaluateConditional({ match: "all", rules }, { p1: [] }, questions)).toBe(true);
    expect(evaluateConditional({ match: "all", rules }, { p1: ["a"] }, questions)).toBe(false);
  });

  it("ignores a rule whose question has been deleted", () => {
    const conditional = {
      match: "all" as const,
      rules: [{ questionId: "gone", operator: "is", value: "a" }],
    };
    expect(evaluateConditional(conditional, {}, questions)).toBe(true);
  });
});
