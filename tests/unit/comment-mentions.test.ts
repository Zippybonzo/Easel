import { mentionedPeople } from "@/editor/comments-store";
import { describe, expect, it } from "vitest";

describe("mentionedPeople", () => {
  it("lists people, not pages, with their names", () => {
    const body = [
      { type: "text", text: "hi ", styles: {} },
      { type: "mention", props: { kind: "user", id: "u1", label: "Kit" } },
      { type: "mention", props: { kind: "page", id: "p1", label: "Plan" } },
    ];
    expect(mentionedPeople(body)).toEqual([{ id: "u1", name: "Kit" }]);
  });
  it("copes with nothing", () => {
    expect(mentionedPeople(null)).toEqual([]);
    expect(mentionedPeople("x")).toEqual([]);
  });
});
