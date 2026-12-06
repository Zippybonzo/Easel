import { liveView } from "./live-view";

export type EmojiItem = {
  id: string;
  native: string;
  name: string;
  onItemClick: () => void;
};

type EmojiRecord = { id: string; name: string; skins: { native: string }[] };

let loading: Promise<{
  search: (q: string) => Promise<EmojiRecord[]>;
  popular: EmojiRecord[];
}> | null = null;

const POPULAR = [
  "+1",
  "heart",
  "smile",
  "joy",
  "tada",
  "fire",
  "rocket",
  "eyes",
  "white_check_mark",
  "sparkles",
  "bulb",
  "warning",
  "pushpin",
  "memo",
  "calendar",
  "star",
];

function load() {
  loading ??= (async () => {
    const [martModule, dataModule] = await Promise.all([
      import("emoji-mart"),
      import("@emoji-mart/data"),
    ]);
    const mart: any = "default" in martModule ? (martModule as any).default : martModule;
    const data: any = "default" in dataModule ? (dataModule as any).default : dataModule;
    await mart.init({ data });
    const emojis = data.emojis as Record<string, EmojiRecord>;
    return {
      search: async (q: string) => ((await mart.SearchIndex.search(q)) ?? []) as EmojiRecord[],
      popular: POPULAR.map((id) => emojis[id]).filter((e): e is EmojiRecord => !!e),
    };
  })();
  return loading;
}

export const EMOJI_QUERY = /^[a-z0-9_+-]+$/i;

export function emojiTriggerValid(textBefore: string): boolean {
  return /(?:^|[\s([{"'])$/.test(textBefore);
}

function textBeforeTrigger(editor: any, query: string): string | null {
  const view = liveView(editor);
  if (!view) return null;
  const { $from } = view.state.selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼");
  const end = before.length - query.length - 1;
  if (end < 0 || before[end] !== ":") return null;
  return before.slice(0, end);
}

export async function emojiItems(editor: any, query: string): Promise<EmojiItem[]> {
  const close = () => setTimeout(() => editor.suggestionMenus?.closeMenu?.(), 0);
  const typed = query.length > 0;
  if (typed) {
    const before = textBeforeTrigger(editor, query);
    if (!EMOJI_QUERY.test(query) || (before !== null && !emojiTriggerValid(before))) {
      close();
      return [];
    }
  }
  const { search, popular } = await load();
  const found = typed ? await search(query) : popular;
  if (!found.length) {
    close();
    return [];
  }
  return found.slice(0, 40).map((emoji) => {
    const native = emoji.skins[0]!.native;
    return {
      id: emoji.id,
      native,
      name: emoji.id,
      onItemClick: () => editor.insertInlineContent([native]),
    };
  });
}
