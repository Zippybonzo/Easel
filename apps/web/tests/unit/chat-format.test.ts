import {
  channelSlug,
  dmKey,
  excerpt,
  ftsQuery,
  isJumbo,
  parseMentions,
  plainBody,
  roomLabel,
} from "@/lib/chat/format";
import { activeTrigger, applyFormat, toDisplay, toTokens } from "@/ui/chat/mentions";
import { describe, expect, it } from "vitest";

const U = "01M7GTD51PJ8XPDYZNZ0DW5KHD";
const R = "01M7GTD51R7T4965PY4VBMAFPG";

describe("chat bodies", () => {
  it("finds each kind of mention once", () => {
    const m = parseMentions(`hey <@${U}> and <@${U}>, ask <@agent:easel> in <#${R}>`);
    expect(m).toEqual({ users: [U], agents: ["easel"], rooms: [R], pages: [], broadcast: null });
  });

  it("reads pages and room-wide pings, the widest ping winning", () => {
    expect(parseMentions(`see <@page:${R}>, <!here> <!channel>`)).toMatchObject({
      pages: [R],
      broadcast: "channel",
    });
    expect(parseMentions("<!here>").broadcast).toBe("here");
    expect(parseMentions("<!everyone>").broadcast).toBe("channel");
    expect(parseMentions("<!nobody>").broadcast).toBeNull();
  });

  it("previews pages, pings, emoji, icons and spoilers as words", () => {
    const body = `# Plan\n-# small\nread <@page:${R}> <!here> <:party:${R}><icon:Rocket:blue> ||secret||`;
    expect(plainBody(body, { page: () => "Roadmap" })).toBe(
      "Plan small read Roadmap @here :party: (spoiler)",
    );
    expect(plainBody("||secret||", {}, { spoilers: true })).toBe("secret");
  });

  it("shows a few emoji, of any kind, large", () => {
    expect(isJumbo("🎉")).toBe(true);
    expect(isJumbo("🎉 👍🏽 🇬🇧")).toBe(true);
    expect(isJumbo(`<:party:${R}> 🎉`)).toBe(true);
    expect(isJumbo("🎉 yes")).toBe(false);
    expect(isJumbo("🎉".repeat(7))).toBe(false);
    expect(isJumbo("")).toBe(false);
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

  it("turns @here, @channel and @everyone typed by hand into pings", () => {
    expect(toTokens("@here look, cc @channel and @everyone", [])).toBe(
      "<!here> look, cc <!channel> and <!everyone>",
    );
    expect(toTokens("mail@here.com @hereby", [])).toBe("mail@here.com @hereby");
  });

  it("edits pages, emoji and icons as words and puts them back", () => {
    const names = {
      person: () => undefined,
      agent: () => undefined,
      room: () => undefined,
      page: () => "Roadmap",
    };
    const body = `<@page:${R}> <:party:${R}> <icon:Rocket:blue> <!here>`;
    const { text, pairs } = toDisplay(body, names);
    expect(text).toBe("@Roadmap :party: :Rocket: @here");
    expect(toTokens(text, pairs)).toBe(body);
  });

  it("wraps, unwraps, quotes and links the selection", () => {
    expect(applyFormat("make bold", 5, 9, ["**", "**"])).toEqual({
      text: "make **bold**",
      start: 7,
      end: 11,
    });
    expect(applyFormat("make **bold**", 7, 11, ["**", "**"])).toEqual({
      text: "make bold",
      start: 5,
      end: 9,
    });
    expect(applyFormat("one\ntwo", 0, 7, "quote").text).toBe("> one\n> two");
    expect(applyFormat("> one\n> two", 0, 11, "quote").text).toBe("one\ntwo");
    const link = applyFormat("see docs", 4, 8, "link");
    expect(link.text).toBe("see [docs](https://)");
    expect(link.text.slice(link.start, link.end)).toBe("https://");
  });

  it("knows what's being typed after @ or #", () => {
    expect(activeTrigger("hello @ad", 9)).toEqual({ kind: "@", query: "ad", start: 6 });
    expect(activeTrigger("#gen", 4)).toEqual({ kind: "#", query: "gen", start: 0 });
    expect(activeTrigger("mail@example", 12)).toBeNull();
    expect(activeTrigger("hi @Ada Lo", 10)).toEqual({ kind: "@", query: "Ada Lo", start: 3 });
    expect(activeTrigger("nice :tad", 9)).toEqual({ kind: ":", query: "tad", start: 5 });
    expect(activeTrigger("at 10:30", 8)).toBeNull();
    expect(activeTrigger("a :b", 4)).toBeNull();
  });
});

describe("stickers", () => {
  it("keeps only the first known sticker and words the rest", async () => {
    const { settleStickers, splitStickers, plainBody } = await import("@/lib/chat/format");
    const body = "hi <sticker:file_aaaa> <sticker:file_bbbb> <sticker:file_zzzz>";
    const kept = settleStickers(body, new Set(["file_aaaa", "file_bbbb"]));
    expect(kept).toBe("hi <sticker:file_aaaa> Sticker Sticker");
    expect(splitStickers(kept)).toEqual({ text: "hi  Sticker Sticker", sticker: "file_aaaa" });
    expect(plainBody("<sticker:file_aaaa>").trim()).toBe("Sticker");
  });
});
