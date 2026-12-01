import type { AccountDTO, MessageDTO, ThreadRow } from "@/lib/mail/types";
import { buildReply, prefixSubject } from "@/ui/mail/compose/reply";
import { describe, expect, it } from "vitest";

const account = (id: string, address: string, kind: "gmail" | "worker" = "gmail"): AccountDTO => ({
  id,
  kind,
  address,
  name: address,
  color: "blue",
  signature: null,
  status: "active",
  syncState: "idle",
  syncError: null,
  lastSyncedAt: null,
  unread: 0,
});
const accounts = [account("g", "me@gmail.com"), account("w", "thomas@zippee.me", "worker")];
const thread = { id: "t1", accountId: "g", subject: "Lunch?" } as ThreadRow;
const message = (over: Partial<MessageDTO> = {}): MessageDTO => ({
  id: "m1",
  threadId: "t1",
  from: { address: "ada@x.test", name: "Ada" },
  to: [{ address: "me@gmail.com" }, { address: "bob@x.test", name: "Bob" }],
  cc: [{ address: "cy@x.test" }],
  bcc: [],
  subject: "Lunch?",
  sentAt: "2026-01-02T03:04:05.000Z",
  outgoing: false,
  unread: false,
  html: null,
  text: "Fancy lunch?",
  snippet: "",
  attachments: [],
  headerId: "abc@x.test",
  ...over,
});

describe("prefixSubject", () => {
  it("never stacks prefixes", () => {
    expect(prefixSubject("Hi", "Re")).toBe("Re: Hi");
    expect(prefixSubject("Re: Hi", "Re")).toBe("Re: Hi");
    expect(prefixSubject("RE: Re: Fwd: Hi", "Re")).toBe("Re: Hi");
    expect(prefixSubject("Re: Hi", "Fwd")).toBe("Fwd: Hi");
    expect(prefixSubject("Fw: Hi", "Fwd")).toBe("Fwd: Hi");
  });
});

describe("buildReply", () => {
  it("replies to the sender from the thread's account, in the thread", () => {
    const r = buildReply("reply", message(), thread, accounts);
    expect(r).toMatchObject({
      accountId: "g",
      to: [{ address: "ada@x.test", name: "Ada" }],
      subject: "Re: Lunch?",
      threadId: "t1",
      replyToMessageId: "m1",
    });
    expect(r.blocks).toBeUndefined();
  });

  it("answers from the alias the mail was sent to", () => {
    const m = message({ to: [{ address: "Thomas@Zippee.me" }] });
    expect(buildReply("reply", m, thread, accounts).accountId).toBe("w");
  });

  it("replies to the recipients of something we sent", () => {
    const m = message({
      outgoing: true,
      from: { address: "me@gmail.com" },
      to: [{ address: "ada@x.test" }, { address: "bob@x.test" }],
    });
    expect(buildReply("reply", m, thread, accounts).to?.map((x) => x.address)).toEqual([
      "ada@x.test",
      "bob@x.test",
    ]);
  });

  it("reply all drops our own addresses and duplicates", () => {
    const m = message({
      to: [{ address: "me@gmail.com" }, { address: "BOB@x.test" }, { address: "bob@x.test" }],
      cc: [{ address: "thomas@zippee.me" }, { address: "cy@x.test" }, { address: "ada@x.test" }],
    });
    const r = buildReply("replyAll", m, thread, accounts);
    expect(r.to?.map((x) => x.address)).toEqual(["ada@x.test", "BOB@x.test"]);
    expect(r.cc?.map((x) => x.address)).toEqual(["cy@x.test"]);
  });

  it("reply all to our own message keeps the original recipients", () => {
    const m = message({
      outgoing: true,
      from: { address: "me@gmail.com" },
      to: [{ address: "ada@x.test" }],
      cc: [],
    });
    expect(buildReply("replyAll", m, thread, accounts).to?.map((x) => x.address)).toEqual([
      "ada@x.test",
    ]);
  });

  it("forwards with the original quoted under header lines, outside the thread", () => {
    const r = buildReply("forward", message({ subject: "Re: Lunch?" }), thread, accounts);
    expect(r).toMatchObject({
      to: [],
      subject: "Fwd: Lunch?",
      threadId: null,
      replyToMessageId: null,
    });
    const types = (r.blocks as any[]).map((b) => b.type);
    expect(types[0]).toBe("paragraph");
    expect(types).toContain("quote");
    const text = JSON.stringify(r.blocks);
    expect(text).toContain("Forwarded message");
    expect(text).toContain("Ada <ada@x.test>");
    expect(text).toContain("Fancy lunch?");
  });

  it("falls back to the first account when the thread's is gone", () => {
    expect(
      buildReply("reply", message(), { ...thread, accountId: "gone" }, accounts).accountId,
    ).toBe("g");
  });
});

import { isValidAddress, mergeRecipients, parseRecipients } from "@/ui/mail/compose/recipients";

describe("recipients", () => {
  it("parses plain, named and separated addresses in pasted order", () => {
    expect(
      parseRecipients('Ada <ada@x.test>, bob@x.test; "Cy, Jr" <cy@x.test>\ndee@x.test'),
    ).toEqual([
      { address: "ada@x.test", name: "Ada" },
      { address: "bob@x.test", name: null },
      { address: "cy@x.test", name: "Cy, Jr" },
      { address: "dee@x.test", name: null },
    ]);
  });

  it("keeps things that are not addresses so they can show as errors", () => {
    expect(parseRecipients("nobody").map((r) => isValidAddress(r.address))).toEqual([false]);
  });

  it("validates", () => {
    for (const ok of ["a@b.co", "first.last+tag@sub.example.org"])
      expect(isValidAddress(ok)).toBe(true);
    for (const bad of ["a@b", "a b@c.de", "@c.de", "a@@c.de", "<a@c.de>"])
      expect(isValidAddress(bad)).toBe(false);
  });

  it("merges without duplicates, ignoring case", () => {
    expect(
      mergeRecipients(
        [{ address: "A@x.test" }],
        [{ address: "a@x.test" }, { address: "b@x.test" }],
      ),
    ).toEqual([{ address: "A@x.test" }, { address: "b@x.test" }]);
  });
});
