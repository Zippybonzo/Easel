import { type BlockSchemaManifest, EASEL_BLOCK_SCHEMA, normaliseBlocks } from "@/lib/block-schema";
import {
  type ChangeKind,
  DIFF_STYLE,
  type DiffBlock,
  type TextPiece,
  diffDocuments,
  diffText,
  sameValue,
} from "./diff";

const HISTORY_MANIFEST: BlockSchemaManifest = {
  ...EASEL_BLOCK_SCHEMA,
  styles: { ...EASEL_BLOCK_SCHEMA.styles, [DIFF_STYLE]: "string" },
};

export type ViewSource = {
  title: string;
  icon: unknown;
  cover: unknown;
  description: string;
  blocks: unknown[];
};

export type HistoryView = {
  highlighted: boolean;
  blocks: DiffBlock[];
  changes: Record<string, ChangeKind> | null;
  counts: Record<ChangeKind, number>;
  title: TextPiece[];
  titleText: string;
  description: TextPiece[];
  icon: unknown;
  cover: unknown;
  iconChanged: boolean;
  coverChanged: boolean;
  /** Page-level fields that changed, in display order. */
  fieldsChanged: string[];
};

const plain = (text: string): TextPiece[] => (text ? [{ text }] : []);

export const normaliseVersionBlocks = (blocks: unknown): DiffBlock[] =>
  normaliseBlocks(blocks, EASEL_BLOCK_SCHEMA) as DiffBlock[];

export function buildView(
  version: ViewSource,
  previous: ViewSource | null,
  highlight: boolean,
): HistoryView {
  const current = normaliseVersionBlocks(version.blocks);
  const base: HistoryView = {
    highlighted: false,
    blocks: current,
    changes: null,
    counts: { added: 0, removed: 0, changed: 0 },
    title: plain(version.title),
    titleText: version.title,
    description: plain(version.description),
    icon: version.icon,
    cover: version.cover,
    iconChanged: false,
    coverChanged: false,
    fieldsChanged: [],
  };
  if (!highlight || !previous) return base;

  const diff = diffDocuments(normaliseVersionBlocks(previous.blocks), current);
  const titleChanged = previous.title !== version.title;
  const descriptionChanged = previous.description !== version.description;
  const iconChanged = !sameValue(previous.icon, version.icon);
  const coverChanged = !sameValue(previous.cover, version.cover);
  return {
    ...base,
    highlighted: true,
    blocks: normaliseBlocks(diff.blocks, HISTORY_MANIFEST) as DiffBlock[],
    changes: diff.changes,
    counts: diff.counts,
    title: titleChanged ? diffText(previous.title, version.title) : base.title,
    titleText: version.title || (titleChanged ? previous.title : ""),
    description: descriptionChanged
      ? diffText(previous.description, version.description)
      : base.description,
    iconChanged: iconChanged && !!version.icon,
    coverChanged: coverChanged && !!version.cover,
    fieldsChanged: [
      ...(titleChanged ? ["title"] : []),
      ...(iconChanged ? ["icon"] : []),
      ...(coverChanged ? ["cover"] : []),
      ...(descriptionChanged ? ["description"] : []),
    ],
  };
}

export function changeSummary(view: HistoryView): string {
  if (!view.highlighted) return "";
  const count = (n: number, what: string) => `${n} ${n === 1 ? "block" : "blocks"} ${what}`;
  const { added, removed, changed } = view.counts;
  const parts = [
    ...(added ? [count(added, "added")] : []),
    ...(changed ? [count(changed, "edited")] : []),
    ...(removed ? [count(removed, "removed")] : []),
  ];
  const fields = view.fieldsChanged.length ? `${view.fieldsChanged.join(", ")} changed` : "";
  const summary = [parts.join(", "), fields].filter(Boolean).join(" · ");
  return summary
    ? summary.charAt(0).toUpperCase() + summary.slice(1)
    : "No changes from the previous version";
}
