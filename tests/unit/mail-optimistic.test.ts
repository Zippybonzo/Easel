import type { FilterGroup, PropertyDTO, RowDTO, ViewDTO } from "@/database/types";
import type { MailDatabaseInfo } from "@/lib/mail/types";
import { rowValuesAfter, rowsLeavingView, stateChange } from "@/ui/mail/app/optimistic";
import {
  getWindows,
  inlineWindow,
  minimiseCompose,
  openCompose,
  resetCompose,
  restoreCompose,
  undockCompose,
} from "@/ui/mail/compose/compose-store";
import { detailAfter } from "@/ui/mail/email-view";
import { beforeEach, describe, expect, it } from "vitest";

const info = {
  props: { state: "p_state", labels: "p_labels" },
  states: {
    Inbox: "s_inbox",
    Unread: "s_unread",
    Starred: "s_star",
    Sent: "s_sent",
    Archived: "s_arch",
    Deleted: "s_del",
    Spam: "s_spam",
  },
} as unknown as MailDatabaseInfo;

const stateProp = {
  id: "p_state",
  name: "State",
  type: "multi_select",
  options: [],
  config: {},
} as unknown as PropertyDTO;

const row = (id: string, states: string[], labels: string[] = []): RowDTO => ({
  id,
  title: "Hello",
  sortIndex: 0,
  createdAt: "",
  archived: false,
  values: { p_state: states, p_labels: labels },
});

const inboxFilter: FilterGroup = {
  op: "and",
  conditions: [
    { property: "p_state", operator: "contains", value: "s_inbox" },
    { property: "p_state", operator: "does_not_contain", value: "s_del" },
    { property: "p_state", operator: "does_not_contain", value: "s_spam" },
  ],
};
const allMailFilter: FilterGroup = {
  op: "and",
  conditions: [
    { property: "p_state", operator: "does_not_contain", value: "s_del" },
    { property: "p_state", operator: "does_not_contain", value: "s_spam" },
  ],
};

const storeWith = (filter: FilterGroup | null) => ({
  database: { properties: [stateProp] } as never,
  view: { id: "v", filter } as unknown as ViewDTO,
  localState: {},
});

describe("instant moves", () => {
  it("takes an archived email out of the Inbox but not out of All mail", () => {
    const r = row("r1", ["s_inbox", "s_unread"]);
    const values = rowValuesAfter(r, info, { inInbox: false });
    expect(values.p_state).toEqual(["s_unread", "s_arch"]);
    expect(rowsLeavingView(storeWith(inboxFilter), [{ row: r, values }])).toEqual(["r1"]);
    expect(rowsLeavingView(storeWith(allMailFilter), [{ row: r, values }])).toEqual([]);
  });

  it("takes a trashed email out of both", () => {
    const r = row("r1", ["s_inbox"]);
    const values = rowValuesAfter(r, info, { trashed: true });
    expect(rowsLeavingView(storeWith(inboxFilter), [{ row: r, values }])).toEqual(["r1"]);
    expect(rowsLeavingView(storeWith(allMailFilter), [{ row: r, values }])).toEqual(["r1"]);
  });

  it("leaves a starred email where it is", () => {
    const r = row("r1", ["s_inbox"]);
    const values = rowValuesAfter(r, info, { starred: true });
    expect(values.p_state).toEqual(["s_inbox", "s_star"]);
    expect(rowsLeavingView(storeWith(inboxFilter), [{ row: r, values }])).toEqual([]);
  });

  it("never hides a row the filter didn't match to begin with", () => {
    const r = row("r1", ["s_del"]);
    const values = rowValuesAfter(r, info, { trashed: true });
    expect(rowsLeavingView(storeWith(inboxFilter), [{ row: r, values }])).toEqual([]);
  });

  it("hides nothing in a view without a filter", () => {
    const r = row("r1", ["s_inbox"]);
    expect(rowsLeavingView(storeWith(null), [{ row: r, values: { p_state: ["s_del"] } }])).toEqual(
      [],
    );
  });

  it("keeps mail we sent out of the Inbox and Archived switches", () => {
    expect(stateChange({ inInbox: false }, true)).toEqual({});
    expect(stateChange({ inInbox: true, trashed: false }, false)).toEqual({
      Inbox: true,
      Archived: false,
      Deleted: false,
    });
    expect(stateChange({ spam: true }, false)).toEqual({ Spam: true, Inbox: false });
  });

  it("moves labels on and off", () => {
    const r = row("r1", ["s_inbox"], ["a", "b"]);
    expect(rowValuesAfter(r, info, { addLabelIds: ["c"], removeLabelIds: ["a"] })).toEqual({
      p_labels: ["b", "c"],
    });
  });

  it("shows the change on the open email at once", () => {
    const detail = {
      kind: "message",
      message: { id: "m", unread: true },
      messages: [{ id: "m", unread: true }],
      thread: {
        id: "t",
        starred: false,
        inInbox: true,
        trashed: false,
        spam: false,
        unread: true,
        labelIds: ["a"],
        autoLabelIds: ["a"],
      },
    } as never;
    const starred = detailAfter(detail, { starred: true, removeLabelIds: ["a"] }) as any;
    expect(starred.thread.starred).toBe(true);
    expect(starred.thread.labelIds).toEqual([]);
    expect(starred.thread.autoLabelIds).toEqual([]);
    const read = detailAfter(detail, { unread: false }) as any;
    expect(read.message.unread).toBe(false);
    expect(read.messages[0].unread).toBe(false);
  });
});

describe("docked replies", () => {
  beforeEach(() => resetCompose());

  it("docks in the conversation and leaves the corner alone", () => {
    const corner = openCompose({ subject: "New" });
    const docked = openCompose({ replyToMessageId: "m1" }, { inline: "t1" });
    const list = getWindows();
    expect(list.find((w) => w.id === corner)?.minimised).toBe(false);
    expect(inlineWindow(list, "t1")?.id).toBe(docked);
    expect(inlineWindow(list, "t2")).toBeUndefined();
  });

  it("is never folded by the corner's own moves", () => {
    const docked = openCompose({ replyToMessageId: "m1" }, { inline: "t1" });
    const a = openCompose({ subject: "A" });
    openCompose({ subject: "B" });
    restoreCompose(a);
    minimiseCompose(docked);
    const win = getWindows().find((w) => w.id === docked)!;
    expect(win.minimised).toBe(false);
    expect(win.inline).toBe("t1");
  });

  it("the newest reply in a conversation is the docked one", () => {
    openCompose({ replyToMessageId: "m1" }, { inline: "t1" });
    const second = openCompose({ replyToMessageId: "m1" }, { inline: "t1" });
    expect(inlineWindow(getWindows(), "t1")?.id).toBe(second);
  });

  it("moves to the corner with what was written, as a draft of the same id", () => {
    const docked = openCompose({ replyToMessageId: "m1", threadId: "t1" }, { inline: "t1" });
    undockCompose(docked, { replyToMessageId: "m1", threadId: "t1", subject: "Re: Hi" }, true);
    const win = getWindows().find((w) => w.id === docked)!;
    expect(win.inline).toBeNull();
    expect(win.minimised).toBe(true);
    expect(win.init.draftId).toBe(docked);
    expect(win.init.subject).toBe("Re: Hi");
    expect(inlineWindow(getWindows(), "t1")).toBeUndefined();
  });

  it("popping out comes to the front and folds the corner's others", () => {
    const corner = openCompose({ subject: "New" });
    const docked = openCompose({ replyToMessageId: "m1" }, { inline: "t1" });
    undockCompose(docked, { replyToMessageId: "m1" }, false);
    const list = getWindows();
    expect(list.find((w) => w.id === docked)?.minimised).toBe(false);
    expect(list.find((w) => w.id === corner)?.minimised).toBe(true);
  });

  it("keeps the corner to its limit when a reply moves there", () => {
    openCompose({ subject: "1" });
    openCompose({ subject: "2" });
    openCompose({ subject: "3" });
    const docked = openCompose({ replyToMessageId: "m1" }, { inline: "t1" });
    undockCompose(docked, { replyToMessageId: "m1" }, true);
    const corner = getWindows().filter((w) => w.inline === null);
    expect(corner).toHaveLength(3);
    expect(corner.some((w) => w.id === docked)).toBe(true);
  });
});
