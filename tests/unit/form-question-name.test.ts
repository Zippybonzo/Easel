import {
  followQuestionName,
  followQuestionType,
  questionPropertyName,
  uniqueQuestionName,
} from "@/forms/question-name";
import { describe, expect, it } from "vitest";

const property = (name: string) => ({ id: "p", name });

describe("a question's property follows its words", () => {
  it("names a placeholder property after the question", () => {
    expect(
      followQuestionName({
        text: "What's your name?",
        previousText: "",
        property: property("Question 2"),
        createdHere: false,
        others: ["Name"],
      }),
    ).toBe("What's your name?");
  });

  it("keeps following while the names agree", () => {
    expect(
      followQuestionName({
        text: "Your work email",
        previousText: "Your email",
        property: property("Your email"),
        createdHere: false,
        others: [],
      }),
    ).toBe("Your work email");
  });

  it("follows a property made in this sitting, whatever its type's name", () => {
    expect(
      followQuestionName({
        text: "Event date",
        previousText: "Event",
        property: property("Date"),
        createdHere: true,
        others: [],
      }),
    ).toBe("Event date");
  });

  it("leaves a property someone named alone", () => {
    expect(
      followQuestionName({
        text: "When is it?",
        previousText: "",
        property: property("Date"),
        createdHere: false,
        others: [],
      }),
    ).toBeNull();
    expect(
      followQuestionName({
        text: "Your email",
        previousText: "Email",
        property: property("Contact"),
        createdHere: false,
        others: [],
      }),
    ).toBeNull();
  });

  it("never takes another property's name or an empty one", () => {
    expect(
      followQuestionName({
        text: "Name",
        previousText: "",
        property: property("Question"),
        createdHere: true,
        others: ["Name", "name 2"],
      }),
    ).toBe("Name 3");
    expect(
      followQuestionName({
        text: "   ",
        previousText: "x",
        property: property("Question"),
        createdHere: true,
        others: [],
      }),
    ).toBeNull();
  });

  it("keeps following after a clash renamed it", () => {
    expect(
      followQuestionName({
        text: "Email address",
        previousText: "Email",
        property: property("Email 2"),
        createdHere: false,
        others: ["Email"],
      }),
    ).toBe("Email address");
  });
});

describe("question names", () => {
  it("is one trimmed line of at most 120 characters", () => {
    expect(questionPropertyName("  Your\n  name  ")).toBe("Your name");
    expect(questionPropertyName("x".repeat(200))).toHaveLength(120);
  });

  it("counts up past names that are taken", () => {
    expect(uniqueQuestionName("Email", [])).toBe("Email");
    expect(uniqueQuestionName("Email", ["email", "Email 2"])).toBe("Email 3");
  });
});

describe("followQuestionType", () => {
  const suggest = (name: string) =>
    /email/i.test(name) ? { type: "email" } : /budget/i.test(name) ? { type: "number" } : null;
  const base = { property: { type: "text" }, createdHere: true, suggest };

  it("turns a fresh short answer asking for an email into Email", () => {
    expect(followQuestionType({ ...base, text: "Your email" })).toBe("email");
  });
  it("leaves other types, other words, and older properties alone", () => {
    expect(followQuestionType({ ...base, text: "Budget" })).toBeNull();
    expect(followQuestionType({ ...base, text: "Anything else?" })).toBeNull();
    expect(followQuestionType({ ...base, text: "Your email", createdHere: false })).toBeNull();
    expect(
      followQuestionType({ ...base, text: "Your email", property: { type: "select" } }),
    ).toBeNull();
  });
});
