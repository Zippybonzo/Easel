import type { InboxItem } from "@/lib/inbox";
import { inboxComment, inboxHref, sameThreadUnread } from "@/ui/app/inbox-target";
import { describe, expect, it } from "vitest";

const item = (
  id: string,
  payload: unknown,
  { page = "P1", read = false }: { page?: string | null; read?: boolean } = {},
): InboxItem => ({
  id,
  kind: "comment_reply",
  read_at: read ? "2026-01-02T00:00:00.000Z" : null,
  created_at: "2026-01-01T00:00:00.000Z",
  page_id: page,
  page_title: null,
  page_icon: null,
  actor_id: null,
  username: null,
  global_name: null,
  avatar_url: null,
  payload_json: typeof payload === "string" ? payload : JSON.stringify(payload),
});

describe("inbox targets", () => {
  it("reads the comment from the payload, as text or object", () => {
    expect(inboxComment(item("a", { commentId: "C1", threadId: "T1" }))).toEqual({
      commentId: "C1",
      threadId: "T1",
    });
    expect(inboxComment({ page_id: "P1", payload_json: { commentId: "C2" } })).toEqual({
      commentId: "C2",
      threadId: null,
    });
    expect(inboxComment(item("a", { snippet: "hi" }))).toBeNull();
    expect(inboxComment(item("a", "not json"))).toBeNull();
    expect(inboxComment(item("a", { commentId: "C1" }, { page: null }))).toBeNull();
  });

  it("links to the exact comment, the page, or Home", () => {
    expect(inboxHref(item("a", { commentId: "C1", threadId: "T1" }), "/w/easel")).toBe(
      "/P1#comment-C1",
    );
    expect(inboxHref(item("a", null), "/w/easel")).toBe("/P1");
    expect(inboxHref(item("a", null, { page: null }), "/w/easel")).toBe("/w/easel");
  });

  it("links a teamspace join request or invite to the teamspace", () => {
    expect(
      inboxHref(
        item("a", { teamspaceId: "T 1", snippet: "Kit asked to join" }, { page: null }),
        "/w/easel",
      ),
    ).toBe("/w/easel/teamspaces/T%201");
    // A page notification that happens to carry a teamspace still opens the page.
    expect(inboxHref(item("a", { teamspaceId: "T1" }), "/w/easel")).toBe("/P1");
  });

  it("links a mention in the page body to its block", () => {
    expect(inboxHref(item("a", { source: "page", blockId: "B1", snippet: "hi" }), "/w/easel")).toBe(
      "/P1#block-B1",
    );
    expect(inboxHref(item("a", { source: "page", blockId: "" }), "/w/easel")).toBe("/P1");
  });

  it("finds the other unread items in the same thread on the same page", () => {
    const opened = item("a", { commentId: "C1", threadId: "T1" });
    const items = [
      opened,
      item("b", { commentId: "C2", threadId: "T1" }),
      item("c", { commentId: "C3", threadId: "T1" }, { read: true }),
      item("d", { commentId: "C4", threadId: "T2" }),
      item("e", { commentId: "C5", threadId: "T1" }, { page: "P2" }),
      item("f", null),
    ];
    expect(sameThreadUnread(items, opened)).toEqual(["b"]);
    expect(sameThreadUnread(items, items[5]!)).toEqual([]);
  });
});
