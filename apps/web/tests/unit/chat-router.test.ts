import { describe, expect, it, vi } from "vitest";
import { chatPush, chatSegments, isChatPath } from "../../src/ui/chat/chat-router";

describe("chat router", () => {
  it("reads chat segments from the path", () => {
    expect(chatSegments("/w/easel/chat")).toEqual([]);
    expect(chatSegments("/w/easel/chat/search")).toEqual(["search"]);
    expect(chatSegments("/w/easel/chat/ROOM/MSG")).toEqual(["ROOM", "MSG"]);
  });
  it("knows chat paths", () => {
    expect(isChatPath("/w/easel/chat/ROOM")).toBe(true);
    expect(isChatPath("/w/easel/chatter")).toBe(false);
    expect(isChatPath("/w/easel/inbox")).toBe(false);
  });
  it("uses the router when not in a browser", () => {
    const router = { push: vi.fn() };
    chatPush(router, "/w/easel/chat/ROOM");
    expect(router.push).toHaveBeenCalledWith("/w/easel/chat/ROOM");
  });
});
