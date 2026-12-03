import {
  channelSlug,
  dmKey,
  excerpt,
  ftsQuery,
  parseMentions,
  plainBody,
  roomLabel,
} from "@/lib/chat/format";
import { activeTrigger, toDisplay, toTokens } from "@/ui/chat/mentions";
import { describe, expect, it } from "vitest";

const U = "01M7GTD51PJ8XPDYZNZ0DW5KHD";
const R = "01M7GTD51R7T4965PY4VBMAFPG";

describe("chat bodies", () => {
  it("finds each kind of mention once", () => {
    const m = parseMentions(`hey <@${U}> and <@${U}>, ask <@agent:easel> in <#${R}>`);
    expect(m).toEqual({ users: [U], agents: ["easel"], rooms: [R] });
  });

  it("spells mentions out and drops Markdown for previews", () => {
    const names = { person: () => "Ada", room: () => "design" };
    expect(plainBody(`**hi** <@${U}>, see <#${R}> and \`code\``, names)).toBe(
      "hi @Ada, see #design and code",
    );
    expect(plainBody("ask <@agent:easel>")).toBe("ask @Easel Agent");
    expect(excerpt("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
  });

  it("writes channel names the way chat apps do", () => {
    expect(channelSlug("  #Design Team__Q3!! ")).toBe("design-team-q3");
    expect(channelSlug("---a---b---")).toBe("a-b");
    expect(channelSlug("Café ☕")).toBe("café");
  });

  it("names rooms", () => {
    expect(roomLabel({ kind: "channel", name: "general" })).toBe("general");
    expect(roomLabel({ kind: "dm", name: null, members: [{ name: "Ada Lovelace" }] })).toBe(
      "Ada Lovelace",
    );
    const four = ["Ada A", "Bo B", "Cy C", "Di D"].map((name) => ({ name }));
    expect(roomLabel({ kind: "group", name: null, members: four })).toBe("Ada, Bo, Cy +1");
    expect(roomLabel({ kind: "group", name: "Launch", members: four })).toBe("Launch");
  });

  it("keys a DM by the pair, whichever way round", () => {
    expect(dmKey("b", "a")).toBe(dmKey("a", "b"));
  });

  it("makes a safe prefix query for search", () => {
    expect(ftsQuery(' launch "plan" ')).toBe('"launch"* "plan"*');
    expect(ftsQuery("  ")).toBeNull();
    expect(ftsQuery("a*(b):c")).toBe('"abc"*');
  });
});

describe("composer mentions", () => {
  it("turns picked labels into tokens, longest first, whole words only", () => {
    const pairs = [
      { label: "@Ada", token: "<@a>" },
      { label: "@Ada Lovelace", token: "<@b>" },
    ];
    expect(toTokens("hi @Ada Lovelace and @Ada, not @Adam", pairs)).toBe(
      "hi <@b> and <@a>, not @Adam",
    );
  });

  it("round-trips a sent message for editing", () => {
    const names = { person: () => "Ada", agent: () => undefined, room: () => "design" };
    const { text, pairs } = toDisplay(`<@${U}> in <#${R}>`, names);
    expect(text).toBe("@Ada in #design");
    expect(toTokens(text, pairs)).toBe(`<@${U}> in <#${R}>`);
  });

  it("knows what's being typed after @ or #", () => {
    expect(activeTrigger("hello @ad", 9)).toEqual({ kind: "@", query: "ad", start: 6 });
    expect(activeTrigger("#gen", 4)).toEqual({ kind: "#", query: "gen", start: 0 });
    expect(activeTrigger("mail@example", 12)).toBeNull();
    expect(activeTrigger("hi @Ada Lo", 10)).toEqual({ kind: "@", query: "Ada Lo", start: 3 });
  });
});
