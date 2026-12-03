/**
 * Images pasted or dropped into a compose body (see ./paste.ts for which ones): placed as image
 * blocks straight away, then uploaded through the editor's `uploadFile`, which shows BlockNote's
 * loading state on the block meanwhile.
 */

type Editor = any;

const isEmptyLine = (block: any) =>
  !block.content || (Array.isArray(block.content) && block.content.length === 0);

/** The block under a point, for a drop. */
export function blockAt(editor: Editor, at: { x: number; y: number }) {
  const view = editor.prosemirrorView;
  const hit = view?.posAtCoords({ left: at.x, top: at.y });
  if (!hit) return null;
  const $pos = view.state.doc.resolve(hit.pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === "blockContainer" && node.attrs.id) return editor.getBlock(node.attrs.id);
  }
  return null;
}

export function countImages(blocks: any[]): number {
  let n = 0;
  for (const block of blocks) {
    if (block.type === "image") n++;
    if (block.children?.length) n += countImages(block.children);
  }
  return n;
}

/**
 * Puts `files` in as image blocks, replacing the anchor (default: the cursor's block) when it's
 * an empty line or going after it otherwise, and leaves the cursor on an empty line below them.
 * Each one uploads on its own; one that fails is taken out again and reported. `track` hears +1
 * as each upload starts and -1 as it settles, so sending can wait. Resolves once all have.
 */
export async function insertImages(
  editor: Editor,
  files: File[],
  {
    anchor,
    onError,
    track,
  }: {
    anchor?: any;
    onError?: (message: string) => void;
    track?: (delta: 1 | -1) => void;
  } = {},
): Promise<void> {
  if (!files.length || !editor.uploadFile) return;
  const at = anchor ?? editor.getTextCursorPosition().block;
  const blocks = files.map((file) => ({ type: "image", props: { name: file.name } }));
  const inserted: any[] =
    isEmptyLine(at) && at.type === "paragraph"
      ? editor.replaceBlocks([at], blocks).insertedBlocks
      : editor.insertBlocks(blocks, at, "after");
  const last = inserted[inserted.length - 1];
  if (last) {
    const doc = editor.document as any[];
    const index = doc.findIndex((b) => b.id === last.id);
    const next = index >= 0 ? doc[index + 1] : undefined;
    const line =
      next && next.type === "paragraph" && isEmptyLine(next)
        ? next
        : editor.insertBlocks([{ type: "paragraph" }], last, "after")[0];
    if (line) editor.setTextCursorPosition(line, "start");
  }
  await Promise.all(
    inserted.map(async (block, i) => {
      const file = files[i]!;
      track?.(1);
      try {
        const result = await editor.uploadFile(file, block.id);
        if (editor.getBlock(block.id))
          editor.updateBlock(
            block.id,
            typeof result === "string" ? { props: { url: result } } : result,
          );
      } catch (e) {
        if (editor.getBlock(block.id)) editor.removeBlocks([block.id]);
        onError?.(
          `Couldn’t upload “${file.name}”${e instanceof Error && e.message ? `: ${e.message}` : "."}`,
        );
      } finally {
        track?.(-1);
      }
    }),
  );
}
