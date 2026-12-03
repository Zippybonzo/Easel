import { _test } from "@/server/chat/agents";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => import("./support/next-headers"));

const P = "01M7GTD51PJ8XPDYZNZ0DW5KHD";
const Q = "01M7GTD51R7T4965PY4VBMAFPG";

describe("an agent's chat answer", () => {
  it("never pings anyone, but keeps page links", () => {
    const body = _test.agentBody(`hey <@${P}> <!channel> see <@page:${Q}> in <#${Q}>`);
    expect(body).toBe(`hey @someone @someone see <@page:${Q}> in #channel`);
  });

  it("notes the pages it made and the sources it cited", () => {
    const body = _test.agentBody("Done, per the plan [1] and the web [2].", {
      made: [P],
      sources: [
        { n: 1, pageId: Q, title: "Plan" },
        { n: 2, url: "https://example.com/x", title: "Example [site]" },
        { n: 3, pageId: P, title: "Not cited" },
      ],
    });
    expect(body).toBe(
      `Done, per the plan [1] and the web [2].\n\n-# Made <@page:${P}>\n-# Sources [1] <@page:${Q}> · [2] [Example site](https://example.com/x)`,
    );
  });

  it("doesn't repeat a page it already linked", () => {
    expect(_test.agentBody(`Made <@page:${P}>`, { made: [P], sources: [] })).toBe(
      `Made <@page:${P}>`,
    );
  });

  it("tells the agent about its tools and how to link pages", () => {
    const text = _test.prompt(
      { kind: "channel", topic: null } as Parameters<typeof _test.prompt>[0],
      "Ada",
      "Ada: hi",
      "general",
    );
    expect(text).toContain("read_chat");
    expect(text).toContain("<@page:PAGE_ID>");
  });
});
