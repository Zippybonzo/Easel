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

describe("comma rules", () => {
  it("adds a comma after openers", () => {
    expect(fixed("However we left early")?.result).toBe("However, we left early");
    expect(fixed("It rained. For example it poured.")?.result).toBe(
      "It rained. For example, it poured.",
    );
    expect(checkWriting("However, we left. Instead of that we stayed.")).toEqual([]);
  });
  it("adds a comma after an opening clause", () => {
    expect(fixed("If you want to go we can leave")?.result).toBe("If you want to go, we can leave");
    expect(fixed("When the bell rang they will come")?.result).toBe(
      "When the bell rang, they will come",
    );
    expect(checkWriting("When they said we should go I agreed")).toEqual([]);
    expect(checkWriting("If you want to go, we can leave")).toEqual([]);
  });
  it("removes stray commas and fixes spacing", () => {
    expect(fixed("Pick one because, it is cheap")?.result).toBe("Pick one because it is cheap");
    expect(fixed("Left,, then right")?.result).toBe("Left, then right");
    expect(fixed("Red , green")?.result).toBe("Red, green");
    expect(fixed("Red,green")?.result).toBe("Red, green");
    expect(checkWriting("It cost 1,000 dollars")).toEqual([]);
  });
});
