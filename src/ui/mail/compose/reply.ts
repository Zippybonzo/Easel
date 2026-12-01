import { blocksFromHtmlQuote } from "@/lib/mail/html";
import type { AccountDTO, MessageDTO, Recipient, ThreadRow } from "@/lib/mail/types";
import type { ComposeInit } from "./compose-store";

export type ReplyMode = "reply" | "replyAll" | "forward";

const lower = (s: string) => s.trim().toLowerCase();

/** "Re: Re: Hi" and "RE: Fwd: Hi" both become "Re: Hi"; the same for Fwd. */
export function prefixSubject(subject: string, prefix: "Re" | "Fwd"): string {
  const bare = subject.replace(/^\s*((re|fwd?|aw|sv|vs)\s*:\s*)+/i, "").trim();
  return `${prefix}: ${bare}`.trim();
}

function dedupe(list: Recipient[], skip: Set<string>): Recipient[] {
  const seen = new Set(skip);
  const out: Recipient[] = [];
  for (const r of list) {
    const key = lower(r.address);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ address: r.address.trim(), name: r.name ?? null });
  }
  return out;
}

/**
 * The account to answer from: the address the mail was sent to, so a reply to something that
 * reached thomas@zippee.me comes from thomas@zippee.me, even inside a Gmail thread. Failing
 * that, the account the thread lives in.
 */
export function pickAccount(
  message: MessageDTO,
  thread: ThreadRow,
  accounts: AccountDTO[],
): AccountDTO | undefined {
  const addressed = new Set([...message.to, ...message.cc].map((r) => lower(r.address)));
  const home = accounts.find((a) => a.id === thread.accountId);
  if (home && addressed.has(lower(home.address))) return home;
  return accounts.find((a) => addressed.has(lower(a.address))) ?? home ?? accounts[0];
}

const forwardHeader = (m: MessageDTO): string[] => {
  const who = (r: Recipient) => (r.name ? `${r.name} <${r.address}>` : r.address);
  const date = new Date(m.sentAt);
  return [
    "---------- Forwarded message ---------",
    `From: ${who(m.from)}`,
    `Date: ${Number.isNaN(date.getTime()) ? m.sentAt : date.toUTCString()}`,
    `Subject: ${m.subject}`,
    ...(m.to.length ? [`To: ${m.to.map(who).join(", ")}`] : []),
    ...(m.cc.length ? [`Cc: ${m.cc.map(who).join(", ")}`] : []),
    "",
  ];
};

export function buildReply(
  mode: ReplyMode,
  message: MessageDTO,
  thread: ThreadRow,
  accounts: AccountDTO[],
): ComposeInit {
  const account = pickAccount(message, thread, accounts);
  const own = new Set(accounts.map((a) => lower(a.address)));
  const accountId = account?.id;

  if (mode === "forward")
    return {
      accountId,
      to: [],
      subject: prefixSubject(message.subject || thread.subject, "Fwd"),
      blocks: [
        { type: "paragraph", props: {}, content: [], children: [] },
        ...blocksFromHtmlQuote(message, forwardHeader(message)),
      ],
      threadId: null,
      replyToMessageId: null,
    };

  const subject = prefixSubject(message.subject || thread.subject, "Re");
  // Answering something we sent goes to whoever it went to, not back to ourselves.
  const sender = message.outgoing || own.has(lower(message.from.address)) ? null : message.from;

  if (mode === "reply")
    return {
      accountId,
      to: sender ? [sender] : dedupe(message.to, new Set()),
      cc: [],
      subject,
      threadId: thread.id,
      replyToMessageId: message.id,
    };

  const to = dedupe([...(sender ? [sender] : []), ...message.to], own);
  const cc = dedupe(message.cc, new Set([...own, ...to.map((r) => lower(r.address))]));
  return {
    accountId,
    to: to.length ? to : dedupe(message.to, new Set()),
    cc,
    subject,
    threadId: thread.id,
    replyToMessageId: message.id,
  };
}
