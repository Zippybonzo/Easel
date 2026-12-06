import type { RowDTO } from "@/database/types";
import type { MailDatabaseInfo } from "@/lib/mail/types";
import { looksLikeReply } from "@/server/mail/store";
import {
  foldConversations,
  folderOf,
  lineNames,
  parsePerson,
  readLine,
  shortName,
  timeSection,
  withStates,
} from "@/ui/mail/app/model";
import { describe, expect, it } from "vitest";

const info = {
  id: "db",
  workspaceId: "ws",
  workspaceSlug: "ws",
  workspaceName: "WS",
  props: {
    subject: "p_subject",
    from: "p_from",
    fromAddress: "p_fromAddress",
    to: "p_to",
    cc: "p_cc",
    date: "p_date",
    labels: "p_labels",
    state: "p_state",
    source: "p_source",
    inReplyTo: "p_irt",
    replies: "p_replies",
    attachments: "p_att",
    preview: "p_preview",
    summary: "p_summary",
    conversation: "p_conv",
    thread: "p_thread",
  },
  states: {
    Inbox: "s_inbox",
    Unread: "s_unread",
    Starred: "s_star",
    Sent: "s_sent",
    Draft: "s_draft",
  },
  sources: {},
} as MailDatabaseInfo;

const text = (t: string) => [{ type: "text", text: t, styles: {} }];
const row = (id: string, values: Record<string, unknown>, title = "Hello"): RowDTO => ({
  id,
  title,
  sortIndex: 0,
  createdAt: "",
  archived: false,
  values,
});

describe("mail app model", () => {
  it("reads people the way the mirror writes them", () => {
    expect(parsePerson("Ada Lovelace <ada@x.com>")).toEqual({
      name: "Ada Lovelace",
      address: "ada@x.com",
      me: false,
    });
    expect(parsePerson("Me (me@zippee.me)")).toEqual({
      name: "me",
      address: "me@zippee.me",
      me: true,
    });
    expect(shortName("Chris Martin")).toBe("Chris M.");
    expect(shortName("chris@x.com")).toBe("chris@x.com");
  });

  it("reads a row's state into flags", () => {
    const line = readLine(
      row("r1", {
        p_from: text("Ada <ada@x.com>"),
        p_state: ["s_inbox", "s_unread"],
        p_date: { start: "2026-11-30T10:00:00Z" },
        p_thread: text("t1"),
      }),
      info,
    );
    expect(line).toMatchObject({
      unread: true,
      inbox: true,
      starred: false,
      sender: "Ada",
      thread: "t1",
    });
  });

  it("folds a conversation's emails into its newest line, by conversation id only", () => {
    const lines = [
      row("a", { p_from: text("Ada <ada@x.com>"), p_thread: text("t1"), p_state: [] }),
      row("b", { p_from: text("Bob <bob@x.com>"), p_thread: text("t2"), p_state: ["s_unread"] }),
      row("c", { p_from: text("Me (me@x.com)"), p_thread: text("t1"), p_state: ["s_unread"] }),
      // Same sender, same subject, different conversation: stays its own line.
      row("d", { p_from: text("Ada <ada@x.com>"), p_thread: text("t3"), p_state: [] }),
    ].map((r) => readLine(r, info));
    const folded = foldConversations(lines);
    expect(folded.map((l) => l.id)).toEqual(["a", "b", "d"]);
    expect(folded[0]).toMatchObject({ count: 2, unread: true, rowIds: ["a", "c"] });
    expect(lineNames(folded[0]!)).toBe("me, Ada");
  });

  it("toggles states without touching the others", () => {
    expect(
      withStates(["s_inbox", "s_unread"], info, { Inbox: false, Starred: true }).sort(),
    ).toEqual(["s_star", "s_unread"].sort());
  });

  it("buckets dates into Notion Mail's sections", () => {
    const now = new Date(2026, 11, 1, 15, 0);
    expect(timeSection(new Date(2026, 11, 1, 9).toISOString(), now).label).toBe("Today");
    expect(timeSection(new Date(2026, 10, 30, 9).toISOString(), now).label).toBe("Yesterday");
    expect(timeSection(new Date(2026, 10, 27).toISOString(), now).label).toBe("Last 7 days");
    expect(timeSection(new Date(2026, 10, 10).toISOString(), now).label).toBe("Last 30 days");
    expect(timeSection(new Date(2025, 2, 10).toISOString(), now).key.startsWith("4-2025")).toBe(
      true,
    );
  });

  it("knows folders by marker or by name", () => {
    expect(folderOf({ name: "Whatever", options: { mailFolder: "spam" } })).toBe("spam");
    expect(folderOf({ name: "Deleted", options: {} })).toBe("trash");
    expect(folderOf({ name: "Hiring", options: {} })).toBeNull();
  });
});

describe("threading", () => {
  it("only lets mail that says it is a reply join by subject", () => {
    expect(looksLikeReply("Re: Invoice 42")).toBe(true);
    expect(looksLikeReply("FWD: notes")).toBe(true);
    expect(looksLikeReply("AW: Termin")).toBe(true);
    expect(looksLikeReply("Your receipt")).toBe(false);
    expect(looksLikeReply("Regarding the plan")).toBe(false);
  });
});
