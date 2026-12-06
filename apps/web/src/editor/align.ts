import { AlignCenter, AlignLeft, AlignRight } from "@/ui/icons";

export type Alignment = "left" | "center" | "right";

export const ALIGNMENTS: { value: Alignment; label: string; Icon: typeof AlignLeft }[] = [
  { value: "left", label: "Align left", Icon: AlignLeft },
  { value: "center", label: "Align center", Icon: AlignCenter },
  { value: "right", label: "Align right", Icon: AlignRight },
];

/** Blocks that can be aligned: the ones whose schema carries a textAlignment prop. */
export const canAlign = (block: any): boolean =>
  !!block && block.props?.textAlignment !== undefined && block.type !== "tabs";

export const alignmentOf = (block: any): Alignment => {
  const value = block?.props?.textAlignment;
  return value === "center" || value === "right" ? value : "left";
};

export function setAlignment(editor: any, blocks: any[], value: Alignment) {
  editor.transact(() => {
    for (const block of blocks)
      if (canAlign(block)) editor.updateBlock(block, { props: { textAlignment: value } } as any);
  });
}
