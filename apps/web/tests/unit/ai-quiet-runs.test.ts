import { readQuietReply, stripLeakedToolCalls } from "@/ai/leaked-tools";
import type { ChatMessage } from "@/ui/ai/agent/conversation-store";
import { settleTurn } from "@/ui/ai/agent/parts";
import { conversationRows, runSummary } from "@/ui/ai/agent/runs";
import { shouldSnapToEnd } from "@/ui/ai/agent/scroll";
import { describe, expect, it } from "vitest";

describe("tool calls written out as text", () => {
  it("takes out each model family's call syntax, and nothing else", () => {
    const leaks = [
      '<function_calls>\n<invoke name="search">\n<parameter name="query">x</parameter>\n</invoke>\n</function_calls>',
      '<tool_call>{"name": "search", "arguments": {"query": "x"}}</tool_call>',
      '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>search\n{"query":"x"}<｜tool▁call▁end｜><｜tool▁calls▁end｜>',
      '<|tool_calls_section_begin|><|tool_call_begin|>functions.search:0<|tool_call_argument_begin|>{"query":"x"}<|tool_call_end|><|tool_calls_section_end|>',
      '[TOOL_CALLS][{"name": "search", "arguments": {"query": "x"}}]',
      '<|python_tag|>{"name": "search", "parameters": {"query": "x"}}',
      '<|channel|>commentary to=functions.search <|constrain|>json<|message|>{"query":"x"}<|call|>',
      '{"name": "search_pages", "arguments": {"query": "x"}}',
      '```json\n{"name": "search_pages", "arguments": {"query": "x"}}\n```',
      // Cut off mid-call by the length limit.
      '<function_calls>\n<invoke name="search">\n<parameter name="query">launch',
    ];
    for (const leak of leaks) expect(stripLeakedToolCalls(leak)).toBe("");
    expect(stripLeakedToolCalls(`All done.\n\n${leaks[1]}`)).toBe("All done.");
    // Ordinary answers, JSON a person asked for, and code are left alone.
    const fine = [
      "The launch is on track. Sam owns QA.",
      '```json\n{"status": "Done", "owner": "Sam"}\n```',
      "Use `search` to find it, or call the function with a name.",
    ];
    for (const text of fine) expect(stripLeakedToolCalls(text)).toBe(text);
    // With the run's tool names, only a call to one of them counts.
    expect(stripLeakedToolCalls('{"name": "sam", "args": {}}', ["search"])).not.toBe("");
  });

  it("is taken out of a settled turn, so a saved chat never shows it", () => {
    const turn = settleTurn({
      parts: [
        {
          type: "text",
          text: 'Here you go.\n<tool_call>{"name":"search","arguments":{}}</tool_call>',
        },
      ],
      cites: [],
    });
    expect(turn.parts).toEqual([{ type: "text", text: "Here you go." }]);
  });
});

describe("a quiet reply", () => {
  const word = "NOTHING_TO_DO";

  it("is the quiet word however it is dressed, or nothing at all", () => {
    for (const text of [
      "NOTHING_TO_DO",
      "**NOTHING_TO_DO**",
      "`NOTHING_TO_DO`",
      "NOTHING_TO_DO.",
      '"NOTHING_TO_DO"',
      "",
      '<function_calls><invoke name="search"></invoke></function_calls>',
    ])
      expect(readQuietReply(text, word)).toEqual({ quiet: true, text: "" });
  });

  it("keeps what the run thought on the way as its notes, punctuation and all", () => {
    expect(readQuietReply("Checked the tracker. Nothing slipped.\n\nNOTHING_TO_DO", word)).toEqual({
      quiet: true,
      text: "Checked the tracker. Nothing slipped.",
    });
  });

  it("is not a reply that says something, which loses only the word", () => {
    expect(readQuietReply("Sam's review is due today. NOTHING_TO_DO else.", word)).toEqual({
      quiet: false,
      text: "Sam's review is due today. else.",
    });
    expect(readQuietReply("How did the review go, Thomas?", word).quiet).toBe(false);
  });
});

describe("background runs in a conversation", () => {
  const user = (id: string, text: string, run?: object): ChatMessage =>
    ({ id, role: "user", turn: { text, ...(run ? { run } : {}) } }) as ChatMessage;
  const reply = (id: string, text: string, extra: object = {}): ChatMessage => ({
    id,
    role: "assistant",
    turn: { parts: text ? [{ type: "text", text }] : [], cites: [], finish: "stop", ...extra },
  });
  const checkIn = (at: string, quiet = false) => ({
    kind: "check_in",
    label: "Check-in",
    at,
    ...(quiet ? { quiet } : {}),
  });

  it("draws each run as a section, and folds a stretch of quiet ones into one line", () => {
    const rows = conversationRows([
      user("1", "Plan the launch"),
      reply("2", "Here's a plan."),
      user("3", "Check-in", checkIn("2026-11-16T09:00:00Z", true)),
      reply("4", "", { quiet: true }),
      user("5", "Check-in", checkIn("2026-11-16T10:00:00Z", true)),
      reply("6", "Looked at the tracker.", { quiet: true }),
      user("7", "Check-in", checkIn("2026-11-16T11:00:00Z", true)),
      reply("8", "", { quiet: true }),
      user("9", "Check-in", checkIn("2026-11-16T12:00:00Z")),
      reply("10", "How did the review go?"),
      user("11", "Check-in", checkIn("2026-11-16T13:00:00Z", true)),
      reply("12", "", { quiet: true }),
    ]);
    expect(rows.map((r) => r.kind)).toEqual(["message", "message", "quiet", "run", "run"]);
    const folded = rows[2];
    expect(folded?.kind === "quiet" && folded.entries.map((e) => e.id)).toEqual(["3", "5", "7"]);
    const spoke = rows[3];
    expect(spoke?.kind === "run" && spoke.entry.quiet).toBe(false);
  });

  it("recognises a check-in saved before runs were marked, and a leaked call as saying nothing", () => {
    const orders =
      "This is a check-in. Look at what you are responsible for, using your instructions and tools…";
    const rows = conversationRows([
      { ...user("1", orders), createdAt: "2026-11-15T09:00:00Z" } as ChatMessage,
      reply("2", '<tool_call>{"name":"search","arguments":{}}</tool_call>'),
    ]);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row?.kind).toBe("run");
    if (row?.kind !== "run") return;
    // The standing orders are never shown as something the person asked.
    expect(row.entry.asked).toBe("");
    expect(row.entry.quiet).toBe(true);
    expect(runSummary(row.entry, false)).toBe("Nothing to raise");
  });

  it("says what a run is doing while it works", () => {
    const rows = conversationRows([
      user("1", "Check-in", checkIn("2026-11-16T09:00:00Z")),
      {
        id: "2",
        role: "assistant",
        turn: {
          parts: [
            {
              type: "tools",
              steps: [
                { id: "s", name: "search", label: "Searching the workspace", state: "running" },
              ],
            },
          ],
          cites: [],
        },
      },
    ]);
    const row = rows[0];
    expect(row?.kind === "run" && runSummary(row.entry, true)).toBe("Searching the workspace…");
  });

  it("doesn't jump to the end when earlier messages are brought in above", () => {
    const page = [user("m5", "a"), reply("m6", "b")];
    const earlier = [user("m3", "c"), reply("m4", "d"), ...page];
    expect(
      shouldSnapToEnd({ threadId: "t", messages: page }, { threadId: "t", messages: earlier }),
    ).toBe(false);
  });
});
