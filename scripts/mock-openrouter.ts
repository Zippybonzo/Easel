/**
 * A stand-in for OpenRouter, for local development and screenshots without a key or a bill.
 *
 *   pnpm ai:mock                      # listens on :8790
 *   OPENROUTER_API_KEY=mock-key
 *   OPENROUTER_BASE_URL=http://127.0.0.1:8790/api/v1     (both in .dev.vars)
 *
 * It speaks the parts of the API Easel uses: the model list, key status, chat completions
 * (streamed or not, with tool calls and JSON mode) and image generation. Replies are canned but
 * shaped like the real thing, including usage and cost, so metering and budgets can be tried.
 *
 * Steering a reply from the prompt, for tests and demos:
 *   [[error]]  a 500 from the provider          [[429]]   a rate limit
 *   [[slow]]   ten times slower streaming       [[long]]  a much longer answer
 *   [[tool:NAME {"json":"args"}]]  call that tool with those arguments
 *   images: [[busy]] turned away once first, [[down]] the Gemini model fails, [[slow]] slower
 *   [[quiet]]  a background run with nothing to say (notes, then NOTHING_TO_DO)
 *   [[leak]]   a tool call written out as text instead of made, as some models do
 *   [[allwell]] a check-in that says "nothing needs action" in prose instead of the quiet word
 *
 * Never part of the Worker bundle: it lives in scripts/ and runs under Node.
 */
import { createServer } from "node:http";
import { deflateSync } from "node:zlib";

const PORT = Number(process.argv.find((a) => a.startsWith("--port="))?.slice(7) ?? 8790);
const LIVE_CATALOG = process.env.MOCK_LIVE_CATALOG !== "0";

type Raw = Record<string, any>;

const model = (
  id: string,
  name: string,
  prompt: number,
  completion: number,
  context: number,
  extra: Partial<{ image: boolean; vision: boolean; tools: boolean; description: string }> = {},
): Raw => ({
  id,
  name,
  created: 1790000000,
  description:
    extra.description ??
    `${name.split(": ").pop()} is a mock catalog entry used for local development of Easel.`,
  context_length: context,
  architecture: {
    input_modalities: extra.vision === false ? ["text"] : ["text", "image"],
    output_modalities: extra.image ? ["image", "text"] : ["text"],
  },
  pricing: {
    prompt: String(prompt / 1_000_000),
    completion: String(completion / 1_000_000),
    ...(extra.image ? { image: "0.04" } : {}),
  },
  top_provider: { context_length: context, max_completion_tokens: 32000, is_moderated: false },
  supported_parameters:
    extra.tools === false
      ? ["max_tokens", "temperature"]
      : ["max_tokens", "temperature", "tools", "tool_choice", "structured_outputs", "reasoning"],
});

const FALLBACK_MODELS: Raw[] = [
  model("anthropic/claude-sonnet-5.5", "Anthropic: Claude Sonnet 5.5", 3, 15, 1_000_000),
  model("anthropic/claude-haiku-5.5", "Anthropic: Claude Haiku 5.5", 1, 5, 200_000),
  model("anthropic/claude-opus-5.5", "Anthropic: Claude Opus 5.5", 5, 25, 1_000_000),
  model("openai/gpt-5.6", "OpenAI: GPT-5.6", 2.5, 15, 400_000),
  model("openai/gpt-5.6-mini", "OpenAI: GPT-5.6 Mini", 0.4, 2, 400_000),
  model("google/gemini-3.1-pro", "Google: Gemini 3.1 Pro", 2, 12, 1_048_576),
  model("google/gemini-3.1-flash", "Google: Gemini 3.1 Flash", 0.3, 2.5, 1_048_576),
  model("google/gemini-3.1-flash-image", "Google: Gemini 3.1 Flash Image", 0.3, 2.5, 65_536, {
    image: true,
    tools: false,
  }),
  model("openai/gpt-5-image", "OpenAI: GPT-5 Image", 5, 20, 128_000, { image: true, tools: false }),
  model("deepseek/deepseek-v4", "DeepSeek: DeepSeek V4", 0.28, 1.1, 164_000, { vision: false }),
  model("mistralai/mistral-large-3", "Mistral: Mistral Large 3", 2, 6, 256_000),
  model("meta-llama/llama-5-70b:free", "Meta: Llama 5 70B (free)", 0, 0, 131_072, {
    vision: false,
  }),
  model("nvidia/nemotron-3.5-super-vl:free", "NVIDIA: Nemotron 3.5 Super VL (free)", 0, 0, 262_144),
  model("qwen/qwen-4-max", "Qwen: Qwen 4 Max", 1.2, 6, 262_144),
];

let liveCatalog: { at: number; data: Raw[] } | null = null;

async function catalog(): Promise<Raw[]> {
  if (!LIVE_CATALOG) return FALLBACK_MODELS;
  if (liveCatalog && Date.now() - liveCatalog.at < 3_600_000) return liveCatalog.data;
  try {
    const res = await fetch("https://openrouter.ai/api/v1/models?output_modalities=text,image", {
      signal: AbortSignal.timeout(8000),
    });
    const body = (await res.json()) as { data?: Raw[] };
    if (res.ok && body.data?.length) {
      liveCatalog = { at: Date.now(), data: body.data };
      return body.data;
    }
  } catch {
    // Offline: the built-in list is plenty to work with.
  }
  return FALLBACK_MODELS;
}

// ---------------------------------------------------------------------------------------------
// Canned writing

const lastOf = (messages: Raw[], role: string): Raw | undefined =>
  [...messages].reverse().find((m) => m.role === role);

const textOf = (message: Raw | undefined): string => {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content))
    return message.content
      .filter((p: Raw) => p.type === "text")
      .map((p: Raw) => p.text)
      .join("\n");
  return "";
};

const clean = (s: string) => s.replace(/\[\[[^\]]*\]\]/g, "").trim();

function writeReply(system: string, user: string, long: boolean): string {
  // Conversation titles: a few plain words, as a real model gives.
  if (/write a title/i.test(system))
    return clean(user)
      .replace(/^request:\s*/i, "")
      .replace(/[?!.].*$/s, "")
      .split(/\s+/)
      .slice(0, 5)
      .join(" ");
  const ask = clean(user);
  const topic = ask.replace(/\s+/g, " ").slice(0, 80) || "your request";
  const sys = system.toLowerCase();
  const source = /<(?:selection|text|content)>([\s\S]*?)<\/(?:selection|text|content)>/i.exec(
    user,
  )?.[1];

  if (source && /shorter|shorten|concise/.test(sys + ask.toLowerCase()))
    return source.trim().split(/(?<=[.!?])\s+/)[0] ?? source.trim();
  if (source && /longer|expand/.test(sys + ask.toLowerCase()))
    return `${source.trim()} It builds on the same idea with a little more room to breathe: the context that makes it matter, an example that makes it concrete, and the next step that follows from it.`;
  if (source && /grammar|spelling|proofread/.test(sys + ask.toLowerCase()))
    return source
      .trim()
      .replace(/\s+/g, " ")
      .replace(/\bi\b/g, "I")
      .replace(/\s([,.!?])/g, "$1");
  if (source && /translat/.test(sys + ask.toLowerCase())) return `(Translated) ${source.trim()}`;
  if (source && /summar/.test(sys + ask.toLowerCase()))
    return `**Summary.** ${source
      .trim()
      .split(/(?<=[.!?])\s+/)
      .slice(0, 2)
      .join(" ")}`;
  if (source && /action items?/.test(sys + ask.toLowerCase()))
    return "- [ ] Confirm the scope with the team\n- [ ] Draft the first version\n- [ ] Share it for review by Friday";
  if (source)
    return `${source.trim().replace(/\s+/g, " ")} (Rewritten to read more clearly, with the same meaning and a steadier rhythm.)`;

  if (/title/.test(sys) && /short|few words|concise/.test(sys)) return topic.slice(0, 40);

  const body = [
    `Here is a first pass at **${topic}**.`,
    "",
    "## The short version",
    "",
    "Start with what the reader needs to decide, then give them just enough to decide it. Everything else can wait for a second page.",
    "",
    "## What to cover",
    "",
    "- **Context**: why this is on the table now",
    "- **Options**: the two or three realistic choices, with what each one costs",
    "- **Recommendation**: the one you would pick, and the reason in a sentence",
    "",
    "## Next steps",
    "",
    "1. Share this draft with the people it affects",
    "2. Collect objections for a week",
    "3. Decide, write it down, and move on",
  ];
  if (long)
    for (let i = 1; i <= 6; i++)
      body.push(
        "",
        `### Detail ${i}`,
        "",
        "A longer section gives streaming something to do. It runs on for a few sentences so the page scrolls, the caret keeps moving, and there is time to press Stop. Nothing in it is true, but all of it is the right shape.",
      );
  return body.join("\n");
}

const STOP = new Set([
  "emails",
  "email",
  "about",
  "from",
  "with",
  "that",
  "this",
  "their",
  "they",
  "them",
  "anything",
  "mail",
  "messages",
  "label",
  "belongs",
  "into",
  "like",
]);

/** Mail's Auto label preview: an email matches when it shares a word with the description. */
function mockLabelPreview(user: string) {
  const description = /Description: (.*)/.exec(user)?.[1] ?? "";
  const [include, exclude = ""] = description.split(/\bnot\b/i);
  const words = (text: string) =>
    [...new Set(text.toLowerCase().match(/[a-z]{4,}/g) ?? [])].filter((w) => !STOP.has(w));
  const wanted = words(include!);
  const unwanted = words(exclude);
  const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, "");
  const results = [...user.matchAll(/<mail id="(e\d+)">([\s\S]*?)<\/mail>/g)].map(
    ([, id, text]) => {
      const lower = text!.toLowerCase();
      const hit = wanted.find((w) => lower.includes(stem(w)));
      const veto = unwanted.find((w) => lower.includes(stem(w)));
      return {
        id,
        match: !!hit && !veto,
        reason: veto
          ? `Mentions “${veto}”, which the label leaves out`
          : hit
            ? `About ${hit}, which the label covers`
            : "Nothing here fits the description",
      };
    },
  );
  return { results };
}

/** Mail's Auto label rewrite: folds the person's ✓ / ✗ examples into the description. */
function mockLabelDescription(user: string) {
  const name = /Label name: (.*)/.exec(user)?.[1]?.trim() ?? "Label";
  const current = /Current description: (.*)/.exec(user)?.[1]?.trim() ?? "";
  const wants = /What the person wants: (.*)/.exec(user)?.[1]?.trim();
  const subjects = (verdict: string) =>
    [...user.matchAll(new RegExp(`verdict="${verdict}">[\\s\\S]*?Subject: (.*)`, "g"))].map((m) =>
      m[1]!.trim().split(/\s+/).slice(0, 3).join(" "),
    );
  const yes = subjects("belongs");
  const no = subjects("does not belong");
  const base = current.startsWith("(none")
    ? `Emails about ${name.toLowerCase()}: anything someone sends you that needs your attention on it.`
    : current;
  const extra = [
    yes.length ? ` Includes mail like “${yes.join("”, “")}”.` : "",
    no.length ? ` Not mail like “${no.join("”, “")}”.` : "",
    wants ? ` ${wants[0]!.toUpperCase()}${wants.slice(1)}.` : "",
  ].join("");
  return {
    description: `${base}${extra}`.slice(0, 600),
    summary:
      yes.length || no.length || wants
        ? "Added your examples and notes."
        : "Drafted from the name.",
  };
}

function sampleFromSchema(schema: Raw | undefined, hint: string, key = ""): unknown {
  if (!schema || typeof schema !== "object") return hint.slice(0, 40) || "Sample";
  if (Array.isArray(schema.enum)) return schema.enum[0];
  if (Array.isArray(schema.anyOf))
    return sampleFromSchema(
      {
        ...(schema.anyOf.find((s: Raw) => s.type !== "null") ?? {}),
        description: schema.description,
      },
      hint,
      key,
    );
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === "object" || schema.properties) {
    const out: Raw = {};
    for (const [name, sub] of Object.entries(schema.properties ?? {}))
      out[name] = sampleFromSchema(sub as Raw, hint, name);
    return out;
  }
  if (type === "array") {
    const item = schema.items ?? {};
    const count = Math.min(3, schema.maxItems ?? 3);
    const about = String(schema.description ?? "").toLowerCase();
    if (/topics|keywords|categories/.test(about) && !item.enum) return ["Illustration", "Review"];
    return Array.from({ length: Math.max(schema.minItems ?? 1, Math.min(count, 2)) }, (_, i) =>
      sampleFromSchema(item, `${hint} ${i + 1}`, key),
    );
  }
  if (type === "number" || type === "integer") return 3;
  if (type === "boolean") return true;
  // Autofill describes each field instead of naming it, so read the description too.
  const about = String(schema.description ?? "").toLowerCase();
  const subject = /Title:\s*(.+)/.exec(hint)?.[1]?.trim() ?? clean(hint).slice(0, 48);
  if (/summary of the page/.test(about))
    return `${subject} is under way: the brief is agreed, a first pass exists, and the open question is how much polish it needs before review.`;
  if (/topics|keywords/.test(about))
    return key === "" ? "Illustration" : ["Illustration", "Review"][Math.abs(subject.length) % 2];
  if (/written in /.test(about))
    return `${subject} (${/written in ([^.]+)/.exec(about)?.[1] ?? "translated"})`;
  if (/yyyy-mm-dd/.test(about)) return "2026-12-01";
  if (/https url/.test(about)) return null;
  const k = key.toLowerCase();
  if (/title|name/.test(k)) return clean(hint).slice(0, 48) || "Untitled";
  if (/icon|emoji/.test(k)) return "✨";
  if (/summary|description/.test(k))
    return `A short summary of ${clean(hint).slice(0, 60) || "this"}.`;
  if (/instruction|prompt/.test(k))
    return `You help with ${clean(hint).slice(0, 80) || "this task"}. Be brief, be specific, and say when you are unsure.`;
  // Compiles in any database, whatever its properties are called.
  if (/formula|expression/.test(k))
    return 'dateBetween(now(), today(), "hours") >= 0 ? "On time" : "Overdue"';
  if (/sentiment/.test(k)) return "Positive";
  return clean(hint).slice(0, 60) || "Sample";
}

function chooseToolCall(messages: Raw[], tools: Raw[]): { name: string; args: Raw } | null {
  const fns = tools.filter((t) => t.type === "function").map((t) => t.function as Raw);
  if (!fns.length) return null;
  const user = textOf(lastOf(messages, "user"));
  const last = messages[messages.length - 1];
  const forced = /\[\[tool:([\w.-]+)\s*(\{[\s\S]*?\})?\]\]/.exec(user);
  const toolTurns = messages.filter((m) => m.role === "tool").length;
  if (forced) {
    if (toolTurns) return null;
    let args: Raw = {};
    try {
      args = forced[2] ? JSON.parse(forced[2]) : {};
    } catch {
      args = {};
    }
    return fns.some((f) => f.name === forced[1]) ? { name: forced[1] as string, args } : null;
  }
  if (last?.role === "tool" && toolTurns >= 2) return null;
  const ask = clean(user).toLowerCase();
  const find = (re: RegExp) => fns.find((f) => re.test(f.name));
  const has = (re: RegExp) => re.test(ask);
  const fill = (fn: Raw): Raw => {
    const props = (fn.parameters?.properties ?? {}) as Record<string, Raw>;
    const out: Raw = {};
    for (const key of (fn.parameters?.required ?? Object.keys(props).slice(0, 1)) as string[])
      out[key] = sampleFromSchema(props[key], clean(user), key);
    if ("query" in props)
      out.query = clean(user)
        .replace(/[?!.]+$/, "")
        .slice(0, 80);
    return out;
  };
  if (!toolTurns) {
    if (has(/\b(create|make|draft|write)\b.*\bpage\b/)) {
      const fn = find(/create_?page/);
      if (fn) return { name: fn.name, args: fill(fn) };
    }
    const search = find(/^search|search_workspace|find_pages/);
    if (search && (has(/\?|find|search|what|who|when|where|how|summar|research|look/) || true))
      return { name: search.name, args: fill(search) };
  } else if (toolTurns === 1) {
    const read = find(/^(read|get|fetch)_?page|open_page/);
    const lastTool = textOf(lastOf(messages, "tool"));
    const id = /"(?:id|pageId)"\s*:\s*"([0-9A-Z]{26})"/.exec(lastTool)?.[1];
    if (read && id && has(/summar|research|detail|read|explain|what/)) {
      const props = Object.keys(read.parameters?.properties ?? {});
      return { name: read.name, args: { [props[0] ?? "pageId"]: id } };
    }
  }
  return null;
}

/** Whether any message the person sent carries a marker (a run's last step adds one of its own). */
const asked = (messages: Raw[], marker: string) =>
  messages.some((m) => m.role === "user" && textOf(m).includes(marker));

function answerFromTools(messages: Raw[]): string {
  const user = clean(textOf(lastOf(messages, "user")));
  const results = messages.filter((m) => m.role === "tool").map((m) => textOf(m));
  const titles = [...results.join("\n").matchAll(/"title"\s*:\s*"([^"]{1,80})"/g)]
    .map((m) => m[1])
    .filter((t, i, all) => t && all.indexOf(t) === i)
    .slice(0, 3);
  if (!titles.length)
    return `I looked through the workspace for **${user.slice(0, 60)}** and didn’t find anything that answers it directly. Try naming the page or the person, and I’ll look again.`;
  return [
    `Here is what the workspace says about **${user.slice(0, 60)}**:`,
    "",
    ...titles.map((t, i) => `- **${t}** covers part of this [${i + 1}]`),
    "",
    `The clearest answer is in *${titles[0]}* [1]. Want me to pull the details into a new page?`,
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------
// HTTP

const estimate = (text: string) => Math.max(1, Math.ceil(text.length / 4));

function usageFor(model: string, prompt: number, completion: number): Raw {
  const free = model.endsWith(":free");
  const cost = free ? 0 : (prompt * 3 + completion * 15) / 1_000_000;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: prompt + completion,
    cost: Number(cost.toFixed(8)),
    prompt_tokens_details: { cached_tokens: 0 },
  };
}

/** Prompts already turned away once by [[busy]]. */
const imageRetried = new Set<string>();

/** A small PNG so image generation has something real to store and show. */
function gradientPng(seed: string, size = 512): Buffer {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const a = [(h >> 16) & 255, (h >> 8) & 255, h & 255];
  const b = [255 - a[1]!, 255 - a[2]!, 255 - a[0]!];
  const row = size * 3 + 1;
  const rawData = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    rawData[y * row] = 0;
    for (let x = 0; x < size; x++) {
      const t = (x + y) / (2 * size);
      const ripple = 0.5 + 0.5 * Math.sin((x * x + y * y) / (size * 14));
      for (let c = 0; c < 3; c++)
        rawData[y * row + 1 + x * 3 + c] = Math.round(
          (a[c]! * (1 - t) + b[c]! * t) * (0.8 + 0.2 * ripple),
        );
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 255]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rawData)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://mock");
  const path = url.pathname.replace(/^\/api\/v1/, "");
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  try {
    if (req.method === "GET" && path === "/models") return send(200, { data: await catalog() });
    if (req.method === "GET" && path === "/images/models")
      return send(200, {
        data: (await catalog())
          .filter((m) => (m.architecture?.output_modalities ?? []).includes("image"))
          .map((m) => ({
            id: m.id,
            name: m.name,
            architecture: m.architecture,
            supported_parameters: {
              aspect_ratio: {
                type: "enum",
                // One model takes only a few shapes, so fitting the shape shows up locally.
                values: m.id.includes("gpt")
                  ? ["1:1", "3:2", "2:3"]
                  : ["1:1", "4:3", "3:4", "16:9", "9:16", "auto"],
              },
              input_references: { type: "range", min: 0, max: 4 },
            },
          })),
      });
    if (req.method === "GET" && path === "/key")
      return send(200, {
        data: {
          label: "sk-or-…mock",
          usage: 12.48,
          limit: 100,
          limit_remaining: 87.52,
          is_free_tier: false,
        },
      });
    if (req.method !== "POST") return send(404, { error: { message: "Not found", code: 404 } });

    const chunks: Buffer[] = [];
    for await (const part of req) chunks.push(part as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Raw;

    if (path === "/images") {
      const prompt = String(body.prompt ?? "");
      // [[busy]]: the first try is turned away, as a busy model does; the next one draws.
      if (prompt.includes("[[busy]]") && !imageRetried.has(prompt)) {
        imageRetried.add(prompt);
        return send(429, { error: { message: "Rate limited", code: 429 } });
      }
      // [[down]]: this model is down whatever is asked, so another one has to draw it.
      if (prompt.includes("[[down]]") && String(body.model).includes("gemini"))
        return send(503, { error: { message: "Provider down", code: 503 } });
      await sleep(prompt.includes("[[slow]]") ? 6000 : 900);
      return send(200, {
        data: [
          {
            b64_json: gradientPng(String(body.prompt ?? "")).toString("base64"),
            media_type: "image/png",
          },
        ],
        usage: { prompt_tokens: 12, completion_tokens: 0, total_tokens: 12, cost: 0.04 },
      });
    }

    if (path !== "/chat/completions")
      return send(404, { error: { message: "Not found", code: 404 } });

    const messages = (body.messages ?? []) as Raw[];
    const user = textOf(lastOf(messages, "user"));
    const system = messages
      .filter((m) => m.role === "system")
      .map(textOf)
      .join("\n");
    if (user.includes("[[error]]"))
      return send(500, { error: { message: "Mock provider failure", code: 500 } });
    if (user.includes("[[429]]"))
      return send(429, { error: { message: "Rate limited", code: 429 } });

    const promptTokens = estimate(JSON.stringify(messages));
    const call = chooseToolCall(messages, (body.tools ?? []) as Raw[]);
    const jsonMode = body.response_format?.type;
    let content = "";
    if (!call) {
      if (jsonMode === "json_schema" && body.response_format.json_schema?.name === "worth_sending")
        // Judged the way a real fast model would: "all is well" isn't worth an interruption.
        content = JSON.stringify({
          send: !/nothing (needs|to)|no action|all is well|all good|nothing is blocked/i.test(user),
        });
      else if (
        jsonMode === "json_schema" &&
        body.response_format.json_schema?.name === "label_preview"
      )
        content = JSON.stringify(mockLabelPreview(user));
      else if (
        jsonMode === "json_schema" &&
        body.response_format.json_schema?.name === "label_description"
      )
        content = JSON.stringify(mockLabelDescription(user));
      else if (jsonMode === "json_schema")
        content = JSON.stringify(
          sampleFromSchema(body.response_format.json_schema?.schema, clean(user)),
        );
      else if (jsonMode === "json_object")
        content = JSON.stringify({ result: clean(user).slice(0, 80) });
      else if (asked(messages, "[[leak]]"))
        content =
          '<function_calls>\n<invoke name="search">\n<parameter name="query">launch</parameter>\n</invoke>\n</function_calls>';
      else if (asked(messages, "[[allwell]]"))
        content =
          "I checked recent activity, my page and message history. The changes are Thomas's own work, nothing is blocked on me, and there are no due follow-ups. Nothing needs action.";
      else if (asked(messages, "[[quiet]]"))
        content =
          "Looked at the launch tracker: nothing has slipped since the last look.\n\nNOTHING_TO_DO";
      else if (messages.some((m) => m.role === "tool")) content = answerFromTools(messages);
      else content = writeReply(system, user, user.includes("[[long]]"));
    }
    const toolCalls = call
      ? [
          {
            id: `call_${Math.random().toString(36).slice(2, 10)}`,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.args) },
          },
        ]
      : undefined;
    const usage = usageFor(
      String(body.model ?? ""),
      promptTokens,
      estimate(content || JSON.stringify(toolCalls)),
    );
    const id = `gen-mock-${Date.now()}`;

    if (!body.stream)
      return send(200, {
        id,
        model: body.model,
        choices: [
          {
            finish_reason: toolCalls ? "tool_calls" : "stop",
            message: { role: "assistant", content: content || null, tool_calls: toolCalls },
          },
        ],
        usage,
      });

    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    const write = (data: unknown) =>
      res.write(`data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`);
    const delay = user.includes("[[slow]]") ? 220 : 22;
    res.write(": OPENROUTER PROCESSING\n\n");
    await sleep(350);
    let open = true;
    req.on("close", () => {
      open = false;
    });
    if (toolCalls) {
      const tc = toolCalls[0]!;
      write({
        id,
        model: body.model,
        choices: [
          {
            delta: {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: tc.id,
                  type: "function",
                  function: { name: tc.function.name, arguments: "" },
                },
              ],
            },
          },
        ],
      });
      for (const piece of tc.function.arguments.match(/.{1,12}/gs) ?? []) {
        await sleep(delay);
        write({
          id,
          model: body.model,
          choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: piece } }] } }],
        });
      }
    } else {
      for (const piece of content.match(/\s*\S+\s*\S*\s*/g) ?? [content]) {
        if (!open) break;
        await sleep(delay);
        write({
          id,
          model: body.model,
          choices: [{ delta: { role: "assistant", content: piece } }],
        });
      }
    }
    write({
      id,
      model: body.model,
      choices: [{ delta: {}, finish_reason: toolCalls ? "tool_calls" : "stop" }],
      usage,
    });
    write("[DONE]");
    res.end();
  } catch (error) {
    send(500, { error: { message: (error as Error).message, code: 500 } });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`mock OpenRouter on http://127.0.0.1:${PORT}/api/v1`);
});
