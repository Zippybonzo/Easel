import { assignmentRole } from "@/lib/inbox-assignment";
import { rankPeople } from "@/lib/rank-people";
import { SHARE_REPEAT_WINDOW_MS, shareRepeatKey } from "@/server/notifications/deferred";
import { describe, expect, it } from "vitest";

describe("assignmentRole", () => {
  it("folds the property of a single-row assignment into the label", () => {
    expect(assignmentRole("assigned", { snippet: "Assignee", rowIds: ["a"] })).toBe("Assignee");
    expect(assignmentRole("assigned", JSON.stringify({ snippet: " Owner, Reviewer " }))).toBe(
      "Owner, Reviewer",
    );
  });
  it("keeps the row titles of a multi-row assignment as a snippet", () => {
    expect(assignmentRole("assigned", { snippet: "A and B", rowIds: ["a", "b"] })).toBeNull();
  });
  it("ignores other kinds and empty payloads", () => {
    expect(assignmentRole("mention", { snippet: "x" })).toBeNull();
    expect(assignmentRole("assigned", null)).toBeNull();
    expect(assignmentRole("assigned", { snippet: " " })).toBeNull();
  });
});

describe("share repeat key", () => {
  it("is stable per page, sharer and person", () => {
    expect(shareRepeatKey("p", "a", "u")).toBe(shareRepeatKey("p", "a", "u"));
    expect(shareRepeatKey("p", "a", "u")).not.toBe(shareRepeatKey("p", "a", "v"));
    expect(SHARE_REPEAT_WINDOW_MS).toBeGreaterThan(30_000);
  });
});

describe("rankPeople edge cases", () => {
  it("keeps duplicate names in input order and tolerates missing names", () => {
    const people = [
      { id: "1", name: "Sam", username: "sam1" },
      { id: "2", name: "Sam", username: "sam2" },
      { id: "3", name: "", username: "samantha" },
    ];
    expect(rankPeople(people, "sam").map((p) => p.id)).toEqual(["1", "2", "3"]);
    expect(rankPeople(people, "sam", { recent: ["2"] }).map((p) => p.id)).toEqual(["2", "1", "3"]);
  });
});
