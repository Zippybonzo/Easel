import type { AiModelRef, AiStreamEvent } from "@/ai/types";
import { vi } from "vitest";
import type { TestEnv } from "./support/harness";

/**
 * Shared set-up for the agent tests: an AI grant for a workspace, and a fake OpenRouter that
 * answers each chat request from a script and remembers what it was sent.
 */

export const MODEL: AiModelRef = {
  id: "test/model",
  name: "Test: Model",
  provider: "test",
  providerName: "Test",
  contextLength: 100_000,
  maxOutput: 8000,
  promptPrice: 1,
  completionPrice: 5,
  imagePrice: null,
  free: false,
  tools: true,
  vision: false,
  reasoning: false,
  structured: true,
  imageOut: false,
};

export async function grantAi(
  env: TestEnv,
  workspaceId: string,
  settings: Record<string, unknown> = {},
  budgetMicros: number | null = null,
) {
  (env as unknown as Record<string, string>).OPENROUTER_API_KEY = "test-key";
  (env as unknown as Record<string, string>).OPENROUTER_BASE_URL = "http://openrouter.test/api/v1";
  await env.DB.prepare(
    `INSERT OR REPLACE INTO workspace_ai (workspace_id, enabled, models_json, monthly_budget_micros, caps_json, settings_json, created_at, updated_at)
     VALUES (?, 1, ?, ?, '{}', ?, '2026-01-01', '2026-01-01')`,
  )
    .bind(workspaceId, JSON.stringify([MODEL]), budgetMicros, JSON.stringify(settings))
    .run();
}

export type Step =
  | { text: string; usage?: { prompt: number; completion: number; cost: number } }
  | {
      calls: { name: string; args: string | Record<string, unknown>; id?: string }[];
      text?: string;
      usage?: { prompt: number; completion: number; cost: number };
    }
  | { status: number; error: string }
  /** Streams this text, then never finishes (for abort tests). */
  | { hang: string };

export type Recorded = { body: any; url: string };

const encoder = new TextEncoder();

function sse(
  chunks: unknown[],
  hang = false,
  signal?: AbortSignal | null,
): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      signal?.addEventListener("abort", () =>
        controller.error(new DOMException("The operation was aborted", "AbortError")),
      );
      for (const chunk of chunks)
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      if (!hang) {
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });
}

/** Installs a fake `fetch` that answers chat completions from `steps`, in order. */
export function fakeOpenRouter(
  steps: Step[],
  options: { oneShot?: string } = {},
): { requests: Recorded[]; remaining: () => number } {
  const queue = [...steps];
  const requests: Recorded[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      requests.push({ body, url });
      // One-shot calls (titles, drafts) answer from `oneShot` without using up the script.
      if (!body.stream && options.oneShot !== undefined)
        return Response.json({
          model: body.model,
          choices: [
            { finish_reason: "stop", message: { role: "assistant", content: options.oneShot } },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0 },
        });
      const step = queue.shift() ?? { text: "(script ran out)" };
      if ("status" in step)
        return new Response(JSON.stringify({ error: { message: step.error, code: step.status } }), {
          status: step.status,
        });
      if ("hang" in step) {
        const stream = sse([{ choices: [{ delta: { content: step.hang } }] }], true, init.signal);
        return new Response(stream, { status: 200 });
      }
      const usage = step.usage ?? { prompt: 100, completion: 20, cost: 0.0002 };
      const usageRaw = {
        prompt_tokens: usage.prompt,
        completion_tokens: usage.completion,
        cost: usage.cost,
      };
      if (!body.stream && "text" in step && !("calls" in step))
        return Response.json({
          model: body.model,
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: step.text } }],
          usage: usageRaw,
        });
      const chunks: unknown[] = [];
      if ("calls" in step) {
        if (step.text) chunks.push({ choices: [{ delta: { content: step.text } }] });
        step.calls.forEach((call, index) => {
          const args = typeof call.args === "string" ? call.args : JSON.stringify(call.args);
          chunks.push({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index,
                      id: call.id ?? `call_${requests.length}_${index}`,
                      type: "function",
                      function: { name: call.name, arguments: "" },
                    },
                  ],
                },
              },
            ],
          });
          chunks.push({
            choices: [{ delta: { tool_calls: [{ index, function: { arguments: args } }] } }],
          });
        });
        chunks.push({ choices: [{ delta: {}, finish_reason: "tool_calls" }], usage: usageRaw });
      } else {
        for (const word of step.text.match(/\S+\s*/g) ?? [step.text])
          chunks.push({ choices: [{ delta: { content: word } }] });
        chunks.push({ choices: [{ delta: {}, finish_reason: "stop" }], usage: usageRaw });
      }
      return new Response(sse(chunks), { status: 200 });
    }),
  );
  return { requests, remaining: () => queue.length };
}

/** Runs a generator to the end, collecting what it yielded and what it returned. */
export async function drain<T>(
  gen: AsyncGenerator<AiStreamEvent, T>,
): Promise<{ events: AiStreamEvent[]; result: T }> {
  const events: AiStreamEvent[] = [];
  for (;;) {
    const next = await gen.next();
    if (next.done) return { events, result: next.value };
    events.push(next.value);
  }
}

export const textOf = (events: AiStreamEvent[]) =>
  events
    .filter((e): e is Extract<AiStreamEvent, { t: "text" }> => e.t === "text")
    .map((e) => e.v)
    .join("");
