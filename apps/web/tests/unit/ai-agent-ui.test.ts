import type { AiStreamEvent } from "@/ai/types";
import {
  type ChatMessage,
  Conversation,
  DRAFT_RESTORED,
  REJOIN_DELAYS,
} from "@/ui/ai/agent/conversation-store";
import {
  clearDraft,
  draftKey,
  isNewDraftKey,
  loadDraft,
  moveDraft,
  resetDrafts,
  saveDraft,
} from "@/ui/ai/agent/drafts";
import { turnText } from "@/ui/ai/agent/parts";
import {
  AWAY_DISTANCE,
  PIN_DISTANCE,
  distanceFromEnd,
  readScroll,
  shouldSnapToEnd,
} from "@/ui/ai/agent/scroll";
import { type AgentDraftState, blankConfig, validateAgentDraft } from "@/ui/ai/agents/lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("drafts", () => {
  beforeEach(() => resetDrafts());

  it("keys a draft by thread, or by the chat not yet started", () => {
    expect(draftKey("t1", "a1")).toBe("t1");
    expect(draftKey(null, null)).toBe("new:");
    expect(draftKey(null, "a1")).toBe("new:a1");
    expect(isNewDraftKey("new:a1")).toBe(true);
    expect(isNewDraftKey("01HX")).toBe(false);
  });

  it("keeps each conversation's words apart and forgets empty ones", () => {
    saveDraft("t1", "first");
    saveDraft("t2", "second");
    expect(loadDraft("t1")).toBe("first");
    expect(loadDraft("t2")).toBe("second");
    saveDraft("t1", "   ");
    expect(loadDraft("t1")).toBe("");
    clearDraft("t2");
    expect(loadDraft("t2")).toBe("");
  });

  it("moves a draft to the thread a new chat became", () => {
    saveDraft("new:", "typing while it answers");
    moveDraft("new:", "t9");
    expect(loadDraft("new:")).toBe("");
    expect(loadDraft("t9")).toBe("typing while it answers");
  });

  it("keeps only the most recent drafts", () => {
    for (let i = 0; i < 45; i++) saveDraft(`t${i}`, `draft ${i}`);
    expect(loadDraft("t0")).toBe("");
    expect(loadDraft("t44")).toBe("draft 44");
  });
});

describe("following a reply", () => {
  const user = (id: string): ChatMessage => ({
    id,
    role: "user",
    turn: { text: "hi", page: null, selection: null, skill: null, mentions: [], mode: "ask" },
  });
  const agent = (id: string): ChatMessage => ({
    id,
    role: "assistant",
    turn: { parts: [], cites: [] },
  });

  it("measures the distance to the end", () => {
    expect(distanceFromEnd({ scrollHeight: 1000, scrollTop: 400, clientHeight: 500 })).toBe(100);
  });

  it("lets go the moment the reader is no longer near the end", () => {
    expect(readScroll(0)).toEqual({ pinned: true, away: false });
    expect(readScroll(PIN_DISTANCE - 1).pinned).toBe(true);
    expect(readScroll(PIN_DISTANCE + 1)).toEqual({ pinned: false, away: false });
    expect(readScroll(AWAY_DISTANCE + 1)).toEqual({ pinned: false, away: true });
  });

  it("snaps for the reader's own message but not for a reply starting", () => {
    const before = { threadId: "t", messages: [user("s1"), agent("s2")] };
    const sent = {
      threadId: "t",
      messages: [...before.messages, user("u-1"), agent("a-1")],
    };
    expect(shouldSnapToEnd(before, sent)).toBe(true);
    // Rejoining a reply adds only the agent's placeholder.
    const rejoined = { threadId: "t", messages: [user("s1"), user("s3"), agent("a-2")] };
    expect(shouldSnapToEnd({ threadId: "t", messages: [user("s1"), user("s3")] }, rejoined)).toBe(
      false,
    );
    // Same list: tokens arriving.
    expect(shouldSnapToEnd(sent, { ...sent, messages: [...sent.messages] })).toBe(false);
  });

  it("snaps when a conversation opens or is swapped", () => {
    const opened = { threadId: "t", messages: [user("s1"), agent("s2")] };
    expect(shouldSnapToEnd({ threadId: "t", messages: [] }, opened)).toBe(true);
    expect(
      shouldSnapToEnd(opened, { threadId: "other", messages: [user("x1"), agent("x2")] }),
    ).toBe(true);
  });

  it("does not snap when the thread is only given its id", () => {
    const messages = [user("u-1"), agent("a-1")];
    expect(shouldSnapToEnd({ threadId: null, messages }, { threadId: "t", messages })).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// The store: a stream that drops is re-joined, and a message that did not arrive comes back

const encoder = new TextEncoder();
function sse(events: AiStreamEvent[]): Response {
  const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(encoder.encode(body), { headers: { "content-type": "text/event-stream" } });
}
const usage = { prompt: 1, completion: 1, cost: 0 } as never;

describe("Conversation", () => {
  const realFetch = globalThis.fetch;
  const delays = [...REJOIN_DELAYS];
  let sent: { url: string; method: string }[];
  let restored: string[];

  beforeEach(() => {
    resetDrafts();
    REJOIN_DELAYS.splice(0, REJOIN_DELAYS.length, 1, 1, 1, 1);
    sent = [];
    restored = [];
    const g = globalThis as Record<string, unknown>;
    g.window = globalThis;
    g.requestAnimationFrame = (fn: (t: number) => void) => setTimeout(() => fn(0), 0);
    g.cancelAnimationFrame = (id: number) => clearTimeout(id);
    g.dispatchEvent = (event: Event) => {
      if (event.type === DRAFT_RESTORED) restored.push((event as CustomEvent<string>).detail);
      return true;
    };
    g.addEventListener = () => {};
    g.removeEventListener = () => {};
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    REJOIN_DELAYS.splice(0, REJOIN_DELAYS.length, ...delays);
    vi.restoreAllMocks();
  });

  const lastTurn = (c: Conversation) => {
    const last = c.get().messages.at(-1);
    if (last?.role !== "assistant") throw new Error("no reply");
    return last.turn;
  };

  it("re-joins a reply whose connection dropped and shows the whole answer", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(url), method: init?.method ?? "GET" });
      if (init?.method === "POST")
        // Cut off: no `done`.
        return sse([
          { t: "meta", threadId: "t1", title: "" } as AiStreamEvent,
          { t: "text", v: "Hel" },
        ]);
      return sse([
        { t: "meta", threadId: "t1" } as AiStreamEvent,
        { t: "text", v: "Hello there" },
        { t: "done", usage, finish: "stop" },
      ]);
    }) as typeof fetch;
    const c = new Conversation();
    await c.send({ prompt: "hi" });
    expect(sent.map((s) => s.method)).toEqual(["POST", "GET"]);
    expect(sent[1]?.url).toBe("/api/ai/threads/t1/stream");
    expect(turnText(lastTurn(c))).toBe("Hello there");
    expect(lastTurn(c).finish).toBe("stop");
    expect(c.get().status).toBe("idle");
    expect(c.get().reconnecting).toBe(false);
  });

  it("reloads the stored thread when the reply finished while it was away", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      sent.push({ url: u, method: init?.method ?? "GET" });
      if (init?.method === "POST")
        return sse([{ t: "meta", threadId: "t1" } as AiStreamEvent, { t: "text", v: "Par" }]);
      if (u.endsWith("/stream")) return new Response(null, { status: 204 });
      return new Response(
        JSON.stringify({
          thread: { id: "t1", title: "Greeting" },
          messages: [
            {
              id: "m1",
              role: "user",
              turn: {
                text: "hi",
                page: null,
                selection: null,
                skill: null,
                mentions: [],
                mode: "ask",
              },
            },
            {
              id: "m2",
              role: "assistant",
              turn: {
                parts: [{ type: "text", text: "Partial and then the rest" }],
                cites: [],
                finish: "stop",
              },
            },
          ],
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const c = new Conversation();
    await c.send({ prompt: "hi" });
    expect(turnText(lastTurn(c))).toBe("Partial and then the rest");
    expect(c.get().title).toBe("Greeting");
    expect(c.get().messages.map((m) => m.id)).toEqual(["m1", "m2"]);
  });

  it("says so, once, when the connection never comes back", async () => {
    let gets = 0;
    globalThis.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST")
        return sse([{ t: "meta", threadId: "t1" } as AiStreamEvent, { t: "text", v: "Par" }]);
      gets++;
      throw new TypeError("offline");
    }) as typeof fetch;
    const c = new Conversation();
    await c.send({ prompt: "hi" });
    expect(gets).toBe(REJOIN_DELAYS.length);
    const parts = lastTurn(c).parts;
    expect(parts.filter((p) => p.type === "error")).toHaveLength(1);
    expect(c.get().status).toBe("idle");
  });

  it("puts a message that never reached the agent back in the prompt", async () => {
    let release: () => void = () => {};
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === "POST" && u.endsWith("/messages")) {
        await new Promise<void>((r) => {
          release = r;
        });
        return sse([{ t: "done", usage, finish: "stop" }]);
      }
      if (u.endsWith("/interject")) throw new TypeError("offline");
      return new Response("{}");
    }) as typeof fetch;
    const c = new Conversation({ threadId: "t1" });
    const first = c.send({ prompt: "start" });
    await vi.waitFor(() => expect(c.get().status).toBe("streaming"));
    await c.send({ prompt: "and also this" });
    await vi.waitFor(() => expect(restored).toContain("t1"));
    expect(loadDraft("t1")).toBe("and also this");
    // Not shown as sent.
    expect(c.get().messages.filter((m) => m.role === "user")).toHaveLength(1);
    release();
    await first;
  });

  it("does not send into a thread that is still opening", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const c = new Conversation({ threadId: "t1", status: "loading" });
    await c.send({ prompt: "too soon" });
    await vi.waitFor(() => expect(loadDraft("t1")).toBe("too soon"));
    expect(fetchMock).not.toHaveBeenCalled();
    clearDraft("t1");
  });
});

describe("validateAgentDraft", () => {
  const draft = (patch: Partial<AgentDraftState> = {}): AgentDraftState => ({
    name: "Weekly notes",
    description: "",
    icon: null,
    instructions: "",
    model: null,
    config: blankConfig(),
    triggers: [],
    visibility: "workspace",
    enabled: true,
    ...patch,
  });

  it("accepts a sound agent", () => {
    expect(validateAgentDraft(draft())).toEqual([]);
  });

  it("names the part of the form each problem belongs to", () => {
    const config = blankConfig();
    const problems = validateAgentDraft(
      draft({
        name: "  ",
        config: { ...config, access: { scope: "selected", pageIds: [], teamspaceIds: [] } },
        triggers: [
          {
            type: "watch",
            cadence: "soon",
            targets: { pageIds: [], databaseIds: [], teamspaceIds: [] },
          } as never,
        ],
      }),
    );
    expect(problems.map((p) => p.section)).toEqual(["name", "s-access", "s-triggers"]);
  });

  it("clears a problem once it is put right", () => {
    const config = blankConfig();
    const bad = draft({
      config: { ...config, access: { scope: "selected", pageIds: [], teamspaceIds: [] } },
    });
    expect(validateAgentDraft(bad)).toHaveLength(1);
    const fixed = draft({
      config: { ...config, access: { scope: "selected", pageIds: ["p1"], teamspaceIds: [] } },
    });
    expect(validateAgentDraft(fixed)).toEqual([]);
  });
});
