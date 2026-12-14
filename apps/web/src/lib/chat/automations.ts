import {
  CUSTOM_EMOJI_TOKEN,
  GIF_TOKEN,
  ICON_TOKEN,
  IMAGE_TOKEN,
  MENTION_TOKEN,
  STICKER_TOKEN,
  plainBody,
} from "./format";
import { CHAT_BODY_MAX, type ChatMessage } from "./types";

/**
 * Chat automations: Slackbot-style rules in Easel Chat. A rule watches a conversation (or every
 * channel) for keywords and answers, either with text the rule's author wrote or with a reply an
 * AI model writes from the rule's instructions and the conversation so far. The answer is posted
 * for everyone ("public") or shown only to the person whose message set it off ("private").
 * Shared by the server (src/server/chat/automations.ts) and the client's rule editor, so the
 * "try it" box in the editor uses the very matcher that runs.
 */

/** The bot's own identity in a room. It is an agent id that is never in `ai_agents`. */
export const BOT_AGENT_ID = "bot";
export const BOT_AGENT = { id: BOT_AGENT_ID, name: "Easel Bot", icon: null } as const;

export type AutomationMatch = "word" | "contains" | "exact";
export type AutomationReply = "text" | "ai";
export type AutomationVisibility = "public" | "private";

export const AUTOMATION_MATCHES: { value: AutomationMatch; label: string; hint: string }[] = [
  {
    value: "word",
    label: "Whole words",
    hint: "“price” matches “the price?” but not “priceless”.",
  },
  { value: "contains", label: "Anywhere in a word", hint: "“price” also matches “priceless”." },
  { value: "exact", label: "The whole message", hint: "Only when the message is the keyword." },
];

export const AUTOMATION_LIMITS = {
  name: 60,
  keywords: 20,
  keyword: 80,
  text: 2000,
  prompt: 1500,
  /** Per workspace. */
  rules: 50,
  /** Rules that may answer one message. */
  perMessage: 3,
  cooldown: { min: 5, aiMin: 30, max: 86_400, default: 60 },
} as const;

export const COOLDOWNS: { value: number; label: string }[] = [
  { value: 10, label: "10 seconds" },
  { value: 60, label: "1 minute" },
  { value: 600, label: "10 minutes" },
  { value: 3600, label: "1 hour" },
  { value: 86_400, label: "1 day" },
];

/** A rule, as the editor and the server's list see it. */
export type ChatAutomation = {
  id: string;
  /** The one conversation it watches; null for every channel in the workspace. */
  roomId: string | null;
  /** For a rule that watches every channel: also DMs and groups (text replies only). */
  includeDms: boolean;
  name: string;
  enabled: boolean;
  keywords: string[];
  match: AutomationMatch;
  reply: AutomationReply;
  visibility: AutomationVisibility;
  /** The reply, for `text` rules. `{user}`, `{channel}` and `{keyword}` are filled in. */
  text: string;
  /** What the AI is told to do, for `ai` rules. */
  prompt: string;
  /** Seconds between answers: per conversation for public rules, per person for private ones. */
  cooldownSeconds: number;
  runCount: number;
  lastRunAt: string | null;
  /** Why the last AI run couldn't answer, if it couldn't. */
  lastError: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

/** What a person may change when making or editing a rule. */
export type AutomationInput = Pick<
  ChatAutomation,
  "name" | "keywords" | "match" | "reply" | "visibility" | "text" | "prompt" | "cooldownSeconds"
> & { enabled?: boolean; roomId?: string | null; includeDms?: boolean };

/**
 * An answer only its asker sees ("Only you can see this"). It lives next to the room's messages
 * but isn't one: it has no sequence number of its own, so it never shows up as unread for anyone
 * else. `afterSeq` is where it sits in the timeline: after the message with that number.
 */
export type ChatWhisper = Pick<ChatMessage, "id" | "roomId" | "body" | "createdAt"> & {
  afterSeq: number;
  replyToId: string | null;
};

export const normaliseKeywords = (list: readonly string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const word = raw.replace(/\s+/g, " ").trim().slice(0, AUTOMATION_LIMITS.keyword);
    const key = word.toLowerCase();
    if (!word || seen.has(key)) continue;
    seen.add(key);
    out.push(word);
    if (out.length >= AUTOMATION_LIMITS.keywords) break;
  }
  return out;
};

/**
 * The words a rule reads in a message: what a person wrote, minus what isn't theirs to say
 * to a bot (quoted text, code, mentions, pictures and GIFs).
 */
export function readableText(body: string): string {
  return plainBody(
    body
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/^>.*$/gm, " ")
      .replace(/`[^`\n]*`/g, " ")
      .replace(MENTION_TOKEN, " ")
      .replace(IMAGE_TOKEN, " ")
      .replace(GIF_TOKEN, " ")
      .replace(STICKER_TOKEN, " ")
      .replace(ICON_TOKEN, " ")
      .replace(CUSTOM_EMOJI_TOKEN, " "),
  );
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NOT_WORD = "[^\\p{L}\\p{N}_]";

function wordPattern(keyword: string): RegExp {
  const body = escapeRegex(keyword.trim()).replace(/\s+/g, "\\s+");
  return new RegExp(`(?:^|${NOT_WORD})${body}(?:$|${NOT_WORD})`, "iu");
}

/** The first keyword the text matches, or null. */
export function matchKeyword(
  rule: { keywords: readonly string[]; match: AutomationMatch },
  body: string,
): string | null {
  const text = readableText(body);
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const keyword of rule.keywords) {
    const word = keyword.replace(/\s+/g, " ").trim();
    if (!word) continue;
    if (rule.match === "contains") {
      if (lower.includes(word.toLowerCase())) return keyword;
    } else if (rule.match === "exact") {
      const bare = lower.replace(/[\s.!?…]+$/u, "");
      if (bare === word.toLowerCase().replace(/[\s.!?…]+$/u, "")) return keyword;
    } else if (wordPattern(word).test(text)) return keyword;
  }
  return null;
}

/** Strips what would turn a name or keyword into a mention or markup when it is dropped into a reply. */
const plain = (text: string) => text.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();

/** Fills `{user}`, `{channel}` and `{keyword}` into a reply the rule's author wrote. */
export function fillTemplate(
  text: string,
  values: { user: string; channel: string; keyword: string },
): string {
  return text
    .replace(/\{user\}/gi, () => plain(values.user))
    .replace(/\{channel\}/gi, () => plain(values.channel))
    .replace(/\{keyword\}/gi, () => plain(values.keyword));
}

/** Room-wide pings are never the bot's to send, whoever wrote the rule. */
export const withoutBroadcasts = (text: string) =>
  text.replace(/<!(?:here|channel|everyone)>/g, "");

/** What the bot may say: no pings, no pictures of its own, and no more than a message holds. */
export function botBody(text: string): string {
  const body = withoutBroadcasts(text)
    .replace(/<(@agent:|@)([A-Za-z0-9_-]{1,40})>/g, "@someone")
    .replace(/<img:[^>]*>/g, "")
    .trim();
  return body.length > CHAT_BODY_MAX ? `${body.slice(0, CHAT_BODY_MAX - 1)}…` : body;
}

/** Why a rule can't be saved as it is, or null. */
export function automationProblem(input: AutomationInput): string | null {
  if (!input.name.trim()) return "Give the automation a name";
  if (input.name.trim().length > AUTOMATION_LIMITS.name)
    return `Names can be ${AUTOMATION_LIMITS.name} characters at most`;
  const keywords = normaliseKeywords(input.keywords);
  if (!keywords.length) return "Add at least one keyword to watch for";
  if (input.includeDms && input.reply === "ai")
    return "AI replies can’t read DMs and group chats, so use a text reply there";
  if (input.reply === "text" && !input.text.trim()) return "Write what the bot should say";
  if (input.reply === "ai" && !input.prompt.trim()) return "Tell the AI what to do";
  if (input.text.length > AUTOMATION_LIMITS.text)
    return `Replies can be ${AUTOMATION_LIMITS.text} characters at most`;
  if (input.prompt.length > AUTOMATION_LIMITS.prompt)
    return `Instructions can be ${AUTOMATION_LIMITS.prompt} characters at most`;
  const min =
    input.reply === "ai" ? AUTOMATION_LIMITS.cooldown.aiMin : AUTOMATION_LIMITS.cooldown.min;
  if (
    !Number.isInteger(input.cooldownSeconds) ||
    input.cooldownSeconds < min ||
    input.cooldownSeconds > AUTOMATION_LIMITS.cooldown.max
  )
    return input.reply === "ai"
      ? `AI replies wait at least ${min} seconds between answers`
      : `Wait at least ${min} seconds between answers`;
  return null;
}
