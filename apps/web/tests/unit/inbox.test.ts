import {
  type InboxItem,
  countUnread,
  filterInbox,
  markInboxRead,
  markInboxUnread,
  parseJsonField,
  payloadSnippet,
} from "@/lib/inbox";
import { describe, expect, it } from "vitest";

const item = (id: string, read_at: string | null = null): InboxItem => ({
  id,
  kind: "mention",
  read_at,
  created_at: "2026-01-01T00:00:00.000Z",
  page_id: null,
  page_title: null,
  page_icon: null,
  actor_id: null,
  username: null,
  global_name: null,
  avatar_url: null,
  payload_json: null,
});

describe("inbox helpers", () => {
  const items = [item("a"), item("b", "2026-01-02T00:00:00.000Z"), item("c")];

  it("filters to unread or returns everything", () => {
    expect(filterInbox(items, "unread").map((n) => n.id)).toEqual(["a", "c"]);
    expect(filterInbox(items, "all")).toBe(items);
  });

  it("counts unread items", () => {
    expect(countUnread(items)).toBe(2);
    expect(countUnread([])).toBe(0);
  });

  it("marks only the requested ids as read", () => {
    const next = markInboxRead(items, ["a"], "2026-02-01T00:00:00.000Z");
    expect(next.map((n) => n.read_at)).toEqual([
      "2026-02-01T00:00:00.000Z",
      "2026-01-02T00:00:00.000Z",
      null,
    ]);
    expect(items[0]!.read_at).toBeNull();
  });

  it("marks everything as read without touching existing read times", () => {
    const next = markInboxRead(items, undefined, "2026-02-01T00:00:00.000Z");
    expect(next.map((n) => n.read_at)).toEqual([
      "2026-02-01T00:00:00.000Z",
      "2026-01-02T00:00:00.000Z",
      "2026-02-01T00:00:00.000Z",
    ]);
  });

  it("returns the same array when nothing changes", () => {
    expect(markInboxRead(items, ["b"])).toBe(items);
    expect(markInboxRead(items, ["missing"])).toBe(items);
    expect(markInboxRead([])).toEqual([]);
  });

  it("marks only the requested read items as unread", () => {
    const next = markInboxUnread(items, ["b", "a"]);
    expect(next.map((n) => n.read_at)).toEqual([null, null, null]);
    expect(items[1]!.read_at).toBe("2026-01-02T00:00:00.000Z");
  });

  it("returns the same array when nothing becomes unread", () => {
    expect(markInboxUnread(items, ["a", "missing"])).toBe(items);
    expect(markInboxUnread([], ["a"])).toEqual([]);
  });

  it("parses json fields leniently", () => {
    expect(parseJsonField('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonField({ a: 1 })).toEqual({ a: 1 });
    expect(parseJsonField("not json")).toBeNull();
    expect(parseJsonField(undefined)).toBeNull();
  });

  it("reads the snippet from string or object payloads", () => {
    expect(payloadSnippet('{"snippet":"hello"}')).toBe("hello");
    expect(payloadSnippet({ snippet: "hi" })).toBe("hi");
    expect(payloadSnippet({ snippet: "" })).toBeNull();
    expect(payloadSnippet({ snippet: 4 })).toBeNull();
    expect(payloadSnippet("oops")).toBeNull();
    expect(payloadSnippet(null)).toBeNull();
  });
});
