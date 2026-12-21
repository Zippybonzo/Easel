"use client";

import { IMAGES_PER_MESSAGE, excerpt, imageToken } from "@/lib/chat/format";
import {
  CHAT_BODY_MAX,
  type ChatMessage,
  type ChatPerson,
  type ChatRoomSummary,
} from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { newId } from "@/lib/ids";
import { uploadFile } from "@/lib/upload";
import { useLauncherClearance } from "@/ui/ai/agent/launcher-clearance";
import { Icon } from "@/ui/icon";
import {
  AtSign,
  Hash,
  ImagePlus,
  Link as LinkIcon,
  Lock,
  Quote,
  SendHorizontal,
  SmilePlus,
  X,
} from "@/ui/icons";
import { PageIcon, type PageIconValue } from "@/ui/page-icon";
import { Tooltip } from "@/ui/tooltip";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ComposerPlus } from "./activities/launcher";
import { AgentBadge, AuthorAvatar } from "./bits";
import { CustomEmoji } from "./body";
import { type Draft, draftKey, drafts } from "./drafts-storage";
import { loadCustomEmoji } from "./emoji";
import { GifPicker } from "./gif-picker";
import { isComposingKey } from "./keys";
import {
  type FormatWrap,
  type MentionPair,
  activeTrigger,
  applyFormat,
  toTokens,
} from "./mentions";
import { type PickedEmoji, ReactionPicker } from "./message";
import { rememberPage } from "./page-refs";
import { StickerPicker } from "./sticker-picker";
import { sortRooms, useChat } from "./store";

// ----- Images -------------------------------------------------------------------------------

/** Pictures chat shows inline. SVG is left out: the server never serves it as an image. */
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
const IMAGE_MAX_BYTES = 25 * 1024 * 1024;

type Attachment = {
  key: string;
  name: string;
  preview: string;
  width: number;
  height: number;
  /** Set once the upload has finished. */
  fileId: string | null;
  progress: number;
  error: string | null;
};

/** A picture's own size, so the message can hold its space before it loads. */
async function imageSize(file: File): Promise<{ width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return { width: 400, height: 300 };
  }
}

/** The images among some files (a paste, a drop, the picker). */
export const imagesIn = (files: Iterable<File> | ArrayLike<File>): File[] =>
  Array.from(files).filter((f) => IMAGE_TYPES.has(f.type));

function readStoredDraft(roomId: string): Draft | undefined {
  try {
    const raw = window.localStorage.getItem(draftKey(roomId));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<Draft> | null;
    if (typeof parsed?.text !== "string" || !Array.isArray(parsed.pairs)) return undefined;
    return { text: parsed.text, pairs: parsed.pairs };
  } catch {
    return undefined;
  }
}

function writeStoredDraft(roomId: string, draft: Draft | null) {
  try {
    if (draft?.text) window.localStorage.setItem(draftKey(roomId), JSON.stringify(draft));
    else window.localStorage.removeItem(draftKey(roomId));
  } catch {
    // Storage full or blocked (private mode): the draft still lives for this visit.
  }
}

/** A pasted web address, and the selected words it can turn into a link label. */
const LINK_PASTE = /^https?:\/\/[^\s)]+$/;
const LINK_LABEL_BAD = /[[\]\n]/;

type PageHit = {
  id: string;
  title: string;
  icon: PageIconValue;
  kind: "page" | "database" | "base";
};
type EmojiHit = { id: string; native?: string; fileId?: string; name: string };

type Suggestion =
  | { kind: "person"; id: string; label: string; person: ChatPerson; inRoom: boolean }
  | { kind: "agent"; id: string; label: string }
  | { kind: "room"; id: string; label: string; room: ChatRoomSummary }
  | { kind: "page"; id: string; label: string; page: PageHit }
  | { kind: "broadcast"; id: "here" | "channel"; label: string }
  | { kind: "emoji"; id: string; label: string; emoji: EmojiHit };

const SECTION: Record<string, string> = {
  here: "In this conversation",
  broadcast: "Notify",
  away: "Not in this conversation",
  page: "Pages",
  room: "Channels",
  emoji: "Emoji",
};
const sectionOf = (s: Suggestion): string =>
  s.kind === "person"
    ? s.inRoom
      ? "here"
      : "away"
    : s.kind === "agent"
      ? "here"
      : s.kind === "broadcast"
        ? "broadcast"
        : s.kind;

// ----- Emoji by name ------------------------------------------------------------------------

type EmojiData = {
  emojis: Record<
    string,
    { id: string; name: string; keywords: string[]; skins: { native: string }[] }
  >;
};
let emojiData: Promise<EmojiData> | null = null;
function loadEmojiData(): Promise<EmojiData> {
  emojiData ??= import("@emoji-mart/data").then((m) => m.default as unknown as EmojiData);
  return emojiData;
}

function useEmojiSearch(query: string | null): EmojiHit[] {
  const [hits, setHits] = useState<EmojiHit[]>([]);
  useEffect(() => {
    if (query === null) return;
    let live = true;
    const q = query.toLowerCase();
    void Promise.all([loadEmojiData(), loadCustomEmoji()]).then(([data, custom]) => {
      if (!live) return;
      const mine = custom
        .filter((e) => e.name.includes(q))
        .sort((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)))
        .map((e) => ({ id: `c:${e.fileId}`, fileId: e.fileId, name: e.name }));
      const all = Object.values(data.emojis);
      const scored: { hit: EmojiHit; score: number }[] = [];
      for (const e of all) {
        const score =
          e.id === q
            ? 0
            : e.id.startsWith(q)
              ? 1
              : e.id.includes(q)
                ? 2
                : e.keywords.some((k) => k.startsWith(q))
                  ? 3
                  : -1;
        if (score >= 0 && e.skins[0])
          scored.push({ hit: { id: e.id, native: e.skins[0].native, name: e.id }, score });
      }
      scored.sort((a, b) => a.score - b.score || a.hit.name.length - b.hit.name.length);
      setHits([...mine, ...scored.map((s) => s.hit)].slice(0, 8));
    });
    return () => {
      live = false;
    };
  }, [query]);
  return query === null ? [] : hits;
}

// ----- Pages --------------------------------------------------------------------------------

function usePageSearch(query: string | null): PageHit[] {
  const [hits, setHits] = useState<PageHit[]>([]);
  useEffect(() => {
    if (query === null || !query.trim()) {
      setHits([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      apiGet<{
        hits: {
          pageId: string;
          title: string;
          icon: PageIconValue;
          kind: PageHit["kind"];
          row: boolean;
        }[];
      }>(`/api/search?q=${encodeURIComponent(query)}&titleOnly=1&limit=6`)
        .then((res) => {
          if (!live) return;
          setHits(
            res.hits
              .filter((h) => !h.row)
              .map((h) => ({
                id: h.pageId,
                title: h.title || "Untitled",
                icon: h.icon,
                kind: h.kind,
              })),
          );
        })
        .catch(() => live && setHits([]));
    }, 160);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);
  return hits;
}

// ----- Formatting ---------------------------------------------------------------------------

type Format = {
  key: string;
  label: string;
  icon: React.ReactNode;
  shortcut: string;
  wrap: [string, string] | "quote" | "link";
};
const FORMATS: Format[] = [
  {
    key: "bold",
    label: "Bold",
    icon: <Icon name="Bold" size={15} />,
    shortcut: "mod+b",
    wrap: ["**", "**"],
  },
  {
    key: "italic",
    label: "Italic",
    icon: <Icon name="Italic" size={15} />,
    shortcut: "mod+i",
    wrap: ["*", "*"],
  },
  {
    key: "underline",
    label: "Underline",
    icon: <Icon name="Underline" size={15} />,
    shortcut: "mod+u",
    wrap: ["__", "__"],
  },
  {
    key: "strike",
    label: "Strikethrough",
    icon: <Icon name="Strikethrough" size={15} />,
    shortcut: "mod+shift+x",
    wrap: ["~~", "~~"],
  },
  {
    key: "code",
    label: "Code",
    icon: <Icon name="Code" size={15} />,
    shortcut: "mod+e",
    wrap: ["`", "`"],
  },
  {
    key: "spoiler",
    label: "Spoiler",
    icon: <Icon name="EyeOff" size={15} />,
    shortcut: "mod+shift+s",
    wrap: ["||", "||"],
  },
  {
    key: "quote",
    label: "Quote",
    icon: <Quote size={15} />,
    shortcut: "mod+shift+.",
    wrap: "quote",
  },
  { key: "link", label: "Link", icon: <LinkIcon size={15} />, shortcut: "mod+k", wrap: "link" },
];

function matchesShortcut(e: React.KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut.split("+");
  const key = parts[parts.length - 1]!;
  const mod = e.metaKey || e.ctrlKey;
  return (
    parts.includes("mod") === mod &&
    parts.includes("shift") === e.shiftKey &&
    !e.altKey &&
    (e.key.toLowerCase() === key || (key === "." && (e.key === ">" || e.key === ".")))
  );
}

export type ComposerHandle = {
  focus: () => void;
  insert: (text: string) => void;
  /** Adds pictures to the message being written (a drop on the room, say). */
  attach: (files: File[]) => void;
};

export const Composer = forwardRef<
  ComposerHandle,
  {
    room: ChatRoomSummary;
    me: string;
    placeholder: string;
    replyTo: ChatMessage | null;
    /** Does this reply ping its author (and wake them, if they're an agent)? */
    replyPing?: boolean;
    onReplyPing?: (ping: boolean) => void;
    onCancelReply: () => void;
    onSend: (body: string) => void;
    onTyping: () => void;
    onEditLast: () => void;
    /** People most active here first: those in the room now, then whoever spoke last. */
    active?: string[];
    /** May this person ping the whole room? (@here always, @channel in small rooms or as a manager) */
    canBroadcast?: { here: boolean; channel: boolean };
    disabled?: boolean;
  }
>(function Composer(
  {
    room,
    me,
    placeholder,
    replyTo,
    replyPing = true,
    onReplyPing,
    onCancelReply,
    onSend,
    onTyping,
    onEditLast,
    active = [],
    canBroadcast = { here: false, channel: false },
    disabled,
  },
  handle,
) {
  const chat = useChat();
  // Read once per mount (the composer is keyed by room), not on every render.
  const [saved] = useState(() => drafts.get(room.id) ?? readStoredDraft(room.id));
  const [text, setText] = useState(saved?.text ?? "");
  const pairs = useRef<MentionPair[]>(saved?.pairs ?? []);
  // A pending write to localStorage, so typing doesn't write on every key.
  const draftWrite = useRef<{
    roomId: string;
    draft: Draft | null;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const flushDraft = () => {
    const pending = draftWrite.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    draftWrite.current = null;
    writeStoredDraft(pending.roomId, pending.draft);
  };
  // Hint under the composer for a send that can't go yet (a picture still uploading, too long).
  const [hint, setHint] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  // Easel Agent's launcher rises above the composer rather than over its send button.
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useLauncherClearance(wrapRef);
  const [caret, setCaret] = useState(0);
  const [selection, setSelection] = useState<[number, number]>([0, 0]);
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [people, setPeople] = useState<ChatPerson[] | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dropping, setDropping] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  // Previews are object URLs: let them go with the composer.
  useEffect(
    () => () => {
      for (const a of attachmentsRef.current) URL.revokeObjectURL(a.preview);
    },
    [],
  );

  const patchAttachment = (key: string, patch: Partial<Attachment>) =>
    setAttachments((prev) => prev.map((a) => (a.key === key ? { ...a, ...patch } : a)));

  const removeAttachment = (key: string) =>
    setAttachments((prev) => {
      const gone = prev.find((a) => a.key === key);
      if (gone) URL.revokeObjectURL(gone.preview);
      return prev.filter((a) => a.key !== key);
    });

  /** Starts uploading pictures straight away, so they're usually ready by the time you send. */
  const attach = (files: File[]) => {
    if (disabled) return;
    const space = IMAGES_PER_MESSAGE - attachmentsRef.current.length;
    for (const file of files.slice(0, Math.max(0, space))) {
      const key = newId();
      const tooBig = file.size > IMAGE_MAX_BYTES;
      const item: Attachment = {
        key,
        name: file.name || "Image",
        preview: URL.createObjectURL(file),
        width: 400,
        height: 300,
        fileId: null,
        progress: 0,
        error: tooBig ? "Images can be 25 MB at most" : null,
      };
      setAttachments((prev) => [...prev, item]);
      if (tooBig) continue;
      void imageSize(file).then((size) => patchAttachment(key, size));
      uploadFile(file, {
        onProgress: (loaded, total) =>
          patchAttachment(key, { progress: total ? loaded / total : 0 }),
      }).then(
        (fileId) => patchAttachment(key, { fileId, progress: 1 }),
        (e: unknown) =>
          patchAttachment(key, {
            error: (e as Error)?.message || "That image couldn’t be uploaded",
          }),
      );
    }
    requestAnimationFrame(() => ref.current?.focus());
  };

  useEffect(() => {
    const draft = { text, pairs: pairs.current };
    drafts.set(room.id, draft);
    const pending = draftWrite.current;
    if (pending) clearTimeout(pending.timer);
    const roomId = room.id;
    const write = {
      roomId,
      draft: text ? draft : null,
      timer: setTimeout(() => {
        if (draftWrite.current === write) draftWrite.current = null;
        writeStoredDraft(roomId, write.draft);
      }, 300),
    };
    draftWrite.current = write;
  }, [room.id, text]);

  // Leaving the room (the composer unmounts) saves what was typed at once.
  useEffect(() => () => flushDraft(), []);

  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => setHint(null), 2500);
    return () => clearTimeout(timer);
  }, [hint]);

  useImperativeHandle(handle, () => ({
    focus: () => ref.current?.focus(),
    insert: (value) => insertAtCaret(value),
    attach: (files) => attach(imagesIn(files)),
  }));

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(Math.round(window.innerHeight * 0.4), el.scrollHeight)}px`;
  }, [text]);

  useEffect(() => {
    if (replyTo) ref.current?.focus();
  }, [replyTo]);

  const trigger = useMemo(() => activeTrigger(text, caret), [text, caret]);
  const open = !!trigger && dismissed !== trigger.start;

  useEffect(() => {
    if (trigger?.kind === "@" && !people) chat.loadPeople().then(setPeople, () => setPeople([]));
  }, [trigger?.kind, people, chat]);

  // A channel's summary only carries a few of its members: the @ list needs all of them, to
  // say who's in it and who wouldn't be told.
  const [channelMembers, setChannelMembers] = useState<Set<string> | null>(null);
  // Someone joined or left: ask again next time.
  useEffect(() => setChannelMembers(null), [room.memberCount]);
  useEffect(() => {
    if (trigger?.kind !== "@" || room.kind !== "channel" || channelMembers) return;
    apiGet<{ members: { id: string }[] }>(`/api/chat/rooms/${room.id}/members`)
      .then((res) => setChannelMembers(new Set(res.members.map((m) => m.id))))
      .catch(() => setChannelMembers(new Set()));
  }, [trigger?.kind, room.kind, room.id, channelMembers]);

  const pageHits = usePageSearch(open && trigger?.kind === "@" ? trigger.query : null);
  const emojiHits = useEmojiSearch(open && trigger?.kind === ":" ? trigger.query : null);

  const suggestions = useMemo<Suggestion[]>(() => {
    if (!trigger) return [];
    const q = trigger.query.toLowerCase();
    // 0: starts with what's typed, 1: a later word does, -1: no match.
    const score = (name: string) => {
      if (!q) return 0;
      const n = name.toLowerCase();
      if (n.startsWith(q)) return 0;
      return n.split(/\s+/).some((w) => w.startsWith(q)) || n.includes(q) ? 1 : -1;
    };
    if (trigger.kind === ":")
      return emojiHits.map((e) => ({
        kind: "emoji" as const,
        id: e.id,
        label: e.fileId ? `:${e.name}:` : (e.native ?? ""),
        emoji: e,
      }));
    if (trigger.kind === "#")
      return sortRooms((chat.rooms ?? []).filter((r) => r.kind === "channel"))
        .filter((r) => score(r.name ?? "") >= 0)
        .slice(0, 8)
        .map((r) => ({ kind: "room" as const, id: r.id, label: `#${r.name}`, room: r }));

    // Who's around ranks first: in the room right now, then whoever spoke most recently.
    const rank = new Map(active.map((id, i) => [id, i]));
    const members = new Set(room.members.map((m) => m.id));
    const byActivity = (a: string, b: string) => (rank.get(a) ?? 1e6) - (rank.get(b) ?? 1e6);

    const agents = room.agents
      .map((id) => chat.agents[id])
      .filter((a): a is NonNullable<typeof a> => !!a && score(a.name) >= 0)
      .sort((a, b) => score(a.name) - score(b.name) || byActivity(a.id, b.id))
      .map((a) => ({ kind: "agent" as const, id: a.id, label: `@${a.name}` }));

    const everyone = new Map<string, ChatPerson>();
    for (const p of [...room.members, ...(people ?? [])]) everyone.set(p.id, p);
    // In a channel `room.members` is a sample; anyone who spoke or is here is in it too.
    const inRoom = (id: string) =>
      members.has(id) || !!channelMembers?.has(id) || (room.kind === "channel" && rank.has(id));
    const candidates = [...everyone.values()].filter((p) => p.id !== me && score(p.name) >= 0);
    const order = (a: ChatPerson, b: ChatPerson) =>
      score(a.name) - score(b.name) || byActivity(a.id, b.id) || a.name.localeCompare(b.name);
    const here = candidates.filter((p) => inRoom(p.id)).sort(order);
    const away =
      room.kind === "channel" || room.kind === "group" || room.kind === "dm"
        ? candidates.filter((p) => !inRoom(p.id)).sort(order)
        : [];
    const asPerson = (p: ChatPerson, isIn: boolean) => ({
      kind: "person" as const,
      id: p.id,
      label: `@${p.name}`,
      person: p,
      inRoom: isIn,
    });

    const broadcast: Suggestion[] = [];
    if (room.kind === "channel" || room.kind === "group")
      for (const id of ["here", "channel"] as const)
        if (
          canBroadcast[id] &&
          (!q || id.startsWith(q) || (id === "channel" && "everyone".startsWith(q)))
        )
          broadcast.push({ kind: "broadcast", id, label: `@${id}` });

    const inHere = [...agents, ...here.slice(0, 6).map((p) => asPerson(p, true))];
    return [
      ...inHere.slice(0, 7),
      ...broadcast,
      ...away.slice(0, q ? 4 : 2).map((p) => asPerson(p, false)),
      ...pageHits.slice(0, 5).map((page) => ({
        kind: "page" as const,
        id: page.id,
        label: `@${page.title}`,
        page,
      })),
    ];
  }, [
    trigger,
    chat.rooms,
    chat.agents,
    room,
    people,
    me,
    active,
    canBroadcast,
    pageHits,
    emojiHits,
    channelMembers,
  ]);

  useEffect(() => setIndex(0), [trigger?.kind, trigger?.query]);
  // Results arrive late and can shorten the list; keep the pick on it, and in view.
  const picked = Math.min(index, suggestions.length - 1);
  const suggestRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    suggestRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [picked]);

  const insertAtCaret = (value: string) => {
    const el = ref.current;
    const at = el?.selectionStart ?? text.length;
    const next = text.slice(0, at) + value + text.slice(el?.selectionEnd ?? at);
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + value.length, at + value.length);
      setCaret(at + value.length);
    });
  };

  /** Puts a picture (emoji, the workspace's own, or an icon) in at the caret. */
  const insertPicture = (picked: PickedEmoji) => {
    if (picked.kind === "native") return insertAtCaret(picked.emoji);
    pairs.current = [...pairs.current, { label: picked.label, token: picked.token }];
    insertAtCaret(`${picked.label} `);
  };

  const choose = (s: Suggestion) => {
    if (!trigger) return;
    const before = text.slice(0, trigger.start);
    const after = text.slice(Math.max(caret, ref.current?.selectionStart ?? caret));
    let insert: string;
    if (s.kind === "emoji") {
      if (s.emoji.fileId) {
        const token = `<:${s.emoji.name}:${s.emoji.fileId}>`;
        pairs.current = [...pairs.current, { label: s.label, token }];
      }
      insert = `${s.label} `;
    } else if (s.kind === "broadcast") {
      insert = `${s.label} `;
    } else {
      const token =
        s.kind === "person"
          ? `<@${s.id}>`
          : s.kind === "agent"
            ? `<@agent:${s.id}>`
            : s.kind === "page"
              ? `<@page:${s.id}>`
              : `<#${s.id}>`;
      if (s.kind === "page") rememberPage({ id: s.id, title: s.page.title, icon: s.page.icon });
      pairs.current = [...pairs.current, { label: s.label, token }];
      insert = `${s.label} `;
    }
    const next = before + insert + after.replace(/^\S*/, "");
    setText(next);
    const at = before.length + insert.length;
    requestAnimationFrame(() => {
      ref.current?.setSelectionRange(at, at);
      setCaret(at);
    });
  };

  const format = (f: Format) => {
    const el = ref.current;
    if (!el) return;
    const result = applyFormat(text, el.selectionStart, el.selectionEnd, f.wrap);
    setText(result.text);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(result.start, result.end);
      setSelection([result.start, result.end]);
      setCaret(result.end);
    });
  };

  const uploading = attachments.some((a) => !a.fileId && !a.error);
  const ready = attachments.filter((a) => a.fileId);
  const send = useCallback(() => {
    const words = toTokens(text, pairs.current).trim();
    // Pictures go below the words, as on Discord; ones that failed stay behind to retry or drop.
    const images = ready.map((a) =>
      imageToken({ fileId: a.fileId!, width: a.width, height: a.height }),
    );
    const body = [words, images.join("\n")].filter(Boolean).join("\n");
    if (!body || disabled) return;
    if (uploading) {
      setHint("Waiting for the picture to finish uploading…");
      return;
    }
    if (body.length > CHAT_BODY_MAX) {
      setHint("Message is too long");
      return;
    }
    onSend(body);
    setText("");
    pairs.current = [];
    drafts.delete(room.id);
    // Sent: the stored draft goes now, not after the debounce.
    if (draftWrite.current) clearTimeout(draftWrite.current.timer);
    draftWrite.current = null;
    writeStoredDraft(room.id, null);
    for (const a of ready) URL.revokeObjectURL(a.preview);
    setAttachments((prev) => prev.filter((a) => !a.fileId));
  }, [text, disabled, onSend, room.id, ready, uploading]);

  const replyPerson = replyTo ? chat.people[replyTo.authorId] : undefined;
  const replyAgent = replyTo?.agentId ? chat.agents[replyTo.agentId] : null;
  const over = text.length > CHAT_BODY_MAX;
  const canSend = (!!text.trim() || ready.length > 0) && !over && !uploading;
  const selecting = focused && selection[1] > selection[0] && !open;

  return (
    <div ref={wrapRef} className="easel-chat-composer-wrap">
      {open && suggestions.length ? (
        <div
          ref={suggestRef}
          className="easel-chat-suggest easel-popper"
          role="listbox"
          aria-label="Suggestions"
        >
          {suggestions.map((s, i) => {
            const section = sectionOf(s);
            const head = i === 0 || sectionOf(suggestions[i - 1]!) !== section;
            return (
              <div key={`${s.kind}:${s.id}`}>
                {head ? (
                  <div className="easel-chat-suggest-head">
                    {trigger?.kind === "#" ? "Channels" : SECTION[section]}
                    {section === "away" ? (
                      <span className="normal-case tracking-normal"> · won’t be notified</span>
                    ) : null}
                  </div>
                ) : null}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === picked}
                  onMouseEnter={() => setIndex(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(s);
                  }}
                  className={cn(
                    "easel-chat-suggest-row",
                    i === picked && "is-active",
                    s.kind === "person" && !s.inRoom && "is-away",
                  )}
                >
                  {s.kind === "person" ? (
                    <AuthorAvatar person={s.person} size={20} />
                  ) : s.kind === "agent" ? (
                    <AuthorAvatar agent={chat.agents[s.id] ?? null} size={20} />
                  ) : s.kind === "page" ? (
                    <span className="flex w-5 justify-center">
                      <PageIcon icon={s.page.icon} kind={s.page.kind} size={16} />
                    </span>
                  ) : s.kind === "broadcast" ? (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent-text)]">
                      <AtSign size={13} />
                    </span>
                  ) : s.kind === "emoji" ? (
                    <span className="flex w-5 justify-center text-[17px] leading-none">
                      {s.emoji.fileId ? (
                        <CustomEmoji name={s.emoji.name} fileId={s.emoji.fileId} />
                      ) : (
                        s.emoji.native
                      )}
                    </span>
                  ) : s.room.visibility === "private" ? (
                    <Lock size={15} className="text-[var(--text-tertiary)]" />
                  ) : (
                    <Hash size={15} className="text-[var(--text-tertiary)]" />
                  )}
                  <span className="truncate">
                    {s.kind === "emoji" ? `:${s.emoji.name}:` : s.label.slice(1)}
                  </span>
                  {s.kind === "agent" ? <AgentBadge /> : null}
                  {s.kind === "broadcast" ? (
                    <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                      {s.id === "here"
                        ? "Everyone here who’s online now"
                        : `Everyone in ${room.kind === "channel" ? "this channel" : "this group"}`}
                    </span>
                  ) : null}
                  {s.kind === "room" && s.room.topic ? (
                    <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                      {s.room.topic}
                    </span>
                  ) : null}
                </button>
              </div>
            );
          })}
        </div>
      ) : null}

      {selecting && !disabled ? (
        <div className="easel-chat-formatbar easel-popper" role="toolbar" aria-label="Formatting">
          {FORMATS.map((f) => (
            <Tooltip key={f.key} label={f.label} shortcut={f.shortcut}>
              <button
                type="button"
                className="easel-chat-format-btn"
                aria-label={f.label}
                onMouseDown={(e) => {
                  e.preventDefault();
                  format(f);
                }}
              >
                {f.icon}
              </button>
            </Tooltip>
          ))}
        </div>
      ) : null}

      <div
        className={cn(
          "easel-chat-composer",
          replyTo && "has-reply",
          disabled && "is-disabled",
          dropping && "is-dropping",
        )}
        onDragOver={(e) => {
          if (disabled || !Array.from(e.dataTransfer.types).includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDropping(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
        }}
        onDrop={(e) => {
          setDropping(false);
          const files = imagesIn(e.dataTransfer.files);
          if (!files.length) return;
          e.preventDefault();
          e.stopPropagation();
          attach(files);
        }}
      >
        {replyTo ? (
          <div className="easel-chat-replybar">
            <span className="min-w-0 truncate">
              Replying to{" "}
              <strong className="font-semibold text-[var(--text-primary)]">
                {replyAgent?.name ?? replyPerson?.name ?? "someone"}
              </strong>
              <span className="ml-1.5 text-[var(--text-tertiary)]">
                {excerpt(replyTo.body, 80, {
                  person: (id) => chat.people[id]?.name,
                  agent: (id) => chat.agents[id]?.name,
                })}
              </span>
            </span>
            {onReplyPing && (replyTo.agentId || replyTo.authorId !== me) ? (
              <Tooltip
                label={
                  replyPing
                    ? replyAgent
                      ? `${replyAgent.name} will answer. Click to reply quietly`
                      : `Pinging ${replyPerson?.name ?? "them"}. Click to reply quietly`
                    : replyAgent
                      ? `${replyAgent.name} won’t answer. Click to ping`
                      : `Not pinging ${replyPerson?.name ?? "them"}. Click to ping`
                }
              >
                <button
                  type="button"
                  aria-pressed={replyPing}
                  aria-label={replyPing ? "Ping on" : "Ping off"}
                  onClick={() => onReplyPing(!replyPing)}
                  className={cn("easel-chat-replyping easel-hover", replyPing && "is-on")}
                >
                  <AtSign size={12} />
                  {replyPing ? "On" : "Off"}
                </button>
              </Tooltip>
            ) : null}
            <button
              type="button"
              aria-label="Cancel reply"
              onClick={onCancelReply}
              className="easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X size={12} />
            </button>
          </div>
        ) : null}
        {attachments.length ? (
          <div className="easel-chat-attachments">
            {attachments.map((a) => (
              <Tooltip key={a.key} label={a.error ?? a.name}>
                <div
                  className={cn(
                    "easel-chat-attachment",
                    !a.fileId && !a.error && "is-uploading",
                    a.error && "is-failed",
                  )}
                >
                  <img src={a.preview} alt={a.name} draggable={false} />
                  {!a.fileId && !a.error ? (
                    <span className="easel-chat-attachment-progress" aria-hidden>
                      <span style={{ width: `${Math.round(Math.max(0.05, a.progress) * 100)}%` }} />
                    </span>
                  ) : null}
                  <button
                    type="button"
                    className="easel-chat-attachment-remove"
                    aria-label={`Remove ${a.name}`}
                    onClick={() => removeAttachment(a.key)}
                  >
                    <X size={11} />
                  </button>
                </div>
              </Tooltip>
            ))}
          </div>
        ) : null}
        <div className="flex items-end gap-1 px-2 py-1.5">
          <input
            ref={fileInput}
            type="file"
            accept={[...IMAGE_TYPES].join(",")}
            multiple
            hidden
            onChange={(e) => {
              attach(imagesIn(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <ComposerPlus
            room={room}
            disabled={disabled}
            uploadDisabled={attachments.length >= IMAGES_PER_MESSAGE}
            onUpload={() => fileInput.current?.click()}
          />
          <textarea
            ref={ref}
            rows={1}
            value={text}
            disabled={disabled}
            placeholder={placeholder}
            aria-label={placeholder}
            spellCheck
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => {
              setText(e.target.value);
              setHint(null);
              setCaret(e.target.selectionStart);
              setSelection([e.target.selectionStart, e.target.selectionEnd]);
              setDismissed(null);
              if (e.target.value) onTyping();
            }}
            onPaste={(e) => {
              // A screenshot or copied picture becomes an attachment; text pastes as usual.
              const files = imagesIn(e.clipboardData.files);
              if (files.length) {
                e.preventDefault();
                attach(files);
                return;
              }
              // A link pasted over selected words becomes a markdown link on those words.
              const el = e.currentTarget;
              const url = e.clipboardData.getData("text/plain").trim();
              const from = el.selectionStart;
              const to = el.selectionEnd;
              if (to <= from || !LINK_PASTE.test(url)) return;
              const label = text.slice(from, to);
              if (LINK_LABEL_BAD.test(label)) return;
              e.preventDefault();
              const insert = `[${label}](${url})`;
              setText(text.slice(0, from) + insert + text.slice(to));
              setHint(null);
              requestAnimationFrame(() => {
                const at = from + insert.length;
                el.setSelectionRange(at, at);
                setCaret(at);
                setSelection([at, at]);
              });
            }}
            onSelect={(e) => {
              const el = e.target as HTMLTextAreaElement;
              setCaret(el.selectionStart);
              setSelection([el.selectionStart, el.selectionEnd]);
            }}
            onKeyDown={(e) => {
              if (isComposingKey(e)) return;
              if (open && suggestions.length) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setIndex((picked + 1) % suggestions.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setIndex((picked - 1 + suggestions.length) % suggestions.length);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  choose(suggestions[picked]!);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setDismissed(trigger?.start ?? null);
                  return;
                }
              }
              const shortcut = FORMATS.find((f) => matchesShortcut(e, f.shortcut));
              if (
                shortcut &&
                (shortcut.key !== "link" ||
                  e.currentTarget.selectionEnd > e.currentTarget.selectionStart)
              ) {
                e.preventDefault();
                e.stopPropagation();
                format(shortcut);
                return;
              }
              if (e.key === "Escape" && replyTo) {
                e.preventDefault();
                onCancelReply();
                return;
              }
              if (e.key === "ArrowUp" && !text) {
                e.preventDefault();
                onEditLast();
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            className="easel-chat-input easel-scroll"
          />
          {over ? (
            <span className="self-center px-1 text-[12px] tabular-nums text-[var(--danger-text)]">
              {CHAT_BODY_MAX - text.length}
            </span>
          ) : null}
          <GifPicker
            disabled={disabled}
            onPick={(token) => {
              // A GIF goes as its own message (a reply, if one is open); the draft stays put.
              onSend(token);
              requestAnimationFrame(() => ref.current?.focus());
            }}
          />
          <StickerPicker
            disabled={disabled}
            onPick={(token) => {
              // Like a GIF, a sticker is its own message and leaves the draft alone.
              onSend(token);
              requestAnimationFrame(() => ref.current?.focus());
            }}
          />
          <ReactionPicker
            open={emojiOpen}
            onOpenChange={setEmojiOpen}
            withIcons
            tooltip="Emoji and icons"
            onPick={insertPicture}
          >
            <button
              type="button"
              disabled={disabled}
              className="easel-chat-composer-btn"
              aria-label="Emoji and icons"
            >
              <SmilePlus size={18} />
            </button>
          </ReactionPicker>
          <Tooltip label="Send" shortcut="enter">
            <button
              type="button"
              onClick={send}
              disabled={disabled || !canSend}
              className={cn("easel-chat-send", canSend && "is-ready")}
              aria-label="Send"
            >
              <SendHorizontal size={16} />
            </button>
          </Tooltip>
        </div>
      </div>
      {hint ? (
        <div className="easel-chat-composer-hint" role="status">
          {hint}
        </div>
      ) : null}
    </div>
  );
});
