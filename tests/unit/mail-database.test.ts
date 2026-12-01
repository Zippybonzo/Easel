import { MAIL_STATES, statesFor } from "@/server/mail/database";
import { describe, expect, it } from "vitest";

// Option ids are the state names here, so the expectations read plainly.
const state = Object.fromEntries(MAIL_STATES.map((s) => [s.name, s.name])) as never;
const m = { state };
const thread = (
  over: Partial<Record<"in_inbox" | "trashed" | "spam" | "starred", number>> = {},
) => ({
  in_inbox: 1,
  trashed: 0,
  spam: 0,
  starred: 0,
  ...over,
});

describe("statesFor: the State tags an email's page carries", () => {
  it("incoming mail in the inbox is Inbox, and Unread until read", () => {
    expect(statesFor(m, thread(), { outgoing: 0, unread: 1 })).toEqual(["Inbox", "Unread"]);
    expect(statesFor(m, thread(), { outgoing: 0, unread: 0 })).toEqual(["Inbox"]);
  });
  it("mail you sent is Sent, never Inbox, even in an inbox conversation", () => {
    expect(statesFor(m, thread(), { outgoing: 1, unread: 0 })).toEqual(["Sent"]);
  });
  it("leaving the inbox is Archived", () => {
    expect(statesFor(m, thread({ in_inbox: 0 }), { outgoing: 0, unread: 0 })).toEqual(["Archived"]);
  });
  it("Deleted wins over Spam, Inbox and Archived", () => {
    expect(statesFor(m, thread({ trashed: 1, spam: 1 }), { outgoing: 0, unread: 0 })).toEqual([
      "Deleted",
    ]);
  });
  it("Spam is not also Inbox", () => {
    expect(statesFor(m, thread({ spam: 1 }), { outgoing: 0, unread: 1 })).toEqual([
      "Spam",
      "Unread",
    ]);
  });
  it("a starred conversation stars every email in it", () => {
    expect(statesFor(m, thread({ starred: 1 }), { outgoing: 1, unread: 0 })).toEqual([
      "Sent",
      "Starred",
    ]);
  });
});
