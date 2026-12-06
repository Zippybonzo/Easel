import { describe, expect, it } from "vitest";
import { NotificationGate, UnreadLedger } from "../src/main/badge";

const n = (tag: string, body = "hi") => ({ tag, title: "Maya", body, path: "/w/acme/chat" });

describe("NotificationGate", () => {
  it("lets one copy of a message through however many tabs ask", () => {
    const gate = new NotificationGate(4000);
    expect(gate.admit(n("room1"), 1000)).toBe(true);
    expect(gate.admit(n("room1"), 1050)).toBe(false);
    expect(gate.admit(n("room1"), 1100)).toBe(false);
  });

  it("lets different messages and later repeats through", () => {
    const gate = new NotificationGate(4000);
    expect(gate.admit(n("room1", "one"), 0)).toBe(true);
    expect(gate.admit(n("room1", "two"), 10)).toBe(true);
    expect(gate.admit(n("room2", "one"), 20)).toBe(true);
    expect(gate.admit(n("room1", "one"), 5000)).toBe(true);
  });
});

describe("UnreadLedger", () => {
  it("counts each workspace once, from its newest report", () => {
    const ledger = new UnreadLedger();
    ledger.report("t1", "acme", { inbox: 2, chatMentions: 1, chatUnread: 3 });
    ledger.report("t2", "acme", { inbox: 3, chatMentions: 1, chatUnread: 3 });
    ledger.report("t3", "globex", { inbox: 1, chatMentions: 0, chatUnread: 0 });
    expect(ledger.badge()).toBe(3 + 1 + 1);
    expect(ledger.forWorkspace("acme").inbox).toBe(3);
  });

  it("forgets closed tabs", () => {
    const ledger = new UnreadLedger();
    ledger.report("t1", "acme", { inbox: 4, chatMentions: 0, chatUnread: 0 });
    ledger.forget("t1");
    expect(ledger.badge()).toBe(0);
    expect(ledger.forWorkspace("acme")).toEqual({ inbox: 0, chatMentions: 0, chatUnread: 0 });
  });
});
