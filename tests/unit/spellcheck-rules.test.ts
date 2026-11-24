import { checkWriting } from "@/editor/spellcheck/rules";
import { describe, expect, it } from "vitest";

const fixed = (text: string) => {
  const issue = checkWriting(text)[0];
  if (!issue) return null;
  const fix = issue.fixes[0];
  return { kind: issue.kind, result: text.slice(0, fix.from) + fix.text + text.slice(fix.to) };
};

describe("checkWriting", () => {
  it("flags repeated words", () => {
    expect(fixed("This is is wrong")).toEqual({ kind: "grammar", result: "This is wrong" });
    expect(checkWriting("He said that that was fine")).toEqual([]);
  });
  it("fixes a/an", () => {
    expect(fixed("It was a apple")?.result).toBe("It was an apple");
    expect(fixed("It was an banana")?.result).toBe("It was a banana");
    expect(checkWriting("a user, an hour, a one-off, an SQL query")).toEqual([]);
  });
  it("catches real-word mistakes", () => {
    expect(fixed("We should of left")?.result).toBe("We should have left");
    expect(fixed("Better then before")?.result).toBe("Better than before");
  });
  it("capitalises sentence starts and I, but not after abbreviations", () => {
    expect(fixed("It works. then it broke.")?.result).toBe("It works. Then it broke.");
    expect(fixed("Then i left")?.result).toBe("Then I left");
    expect(checkWriting("Use tools, e.g. a hammer. Or see Dr. smith")).toHaveLength(0);
  });
  it("suggests shorter phrasing as clarity", () => {
    expect(fixed("We did it in order to win")).toEqual({
      kind: "clarity",
      result: "We did it to win",
    });
    expect(fixed("This is very good")?.result).toBe("This is good");
  });
});
