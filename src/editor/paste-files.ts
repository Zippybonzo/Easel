import { uploadFile } from "@/lib/upload";

const BLOCK_FOR_MIME = (mime: string): "image" | "video" | "audio" | "file" => {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "file";
};

/**
 * Whether a paste should be treated as a file drop rather than as content.
 *
 * BlockNote checks clipboard types in a fixed order that puts `Files` last, so an
 * image copied from a web page (which carries both `text/html` and `Files`) pastes
 * as a hotlinked `<img>` instead of being uploaded. Files win here — but only when
 * the clipboard has no real text, so pasting from apps that attach a bitmap preview
 * alongside their text (spreadsheets, for one) still pastes the text.
 */
export function shouldPasteAsFiles(event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data?.files?.length) return false;
  return !data.getData("text/plain").trim();
}

export async function pasteFiles(
  editor: any,
  files: File[],
  options: { teamspaceId?: string | null } = {},
): Promise<void> {
  let anchor = editor.getTextCursorPosition()?.block;
  if (!anchor) return;

  for (const file of files) {
    const type = BLOCK_FOR_MIME(file.type || "");
    const placeholder = { type, props: { name: file.name } };

    // Reuse the current block when it is an empty paragraph, so pasting into a fresh
    // line does not leave a blank one above the file.
    const isEmptyParagraph =
      anchor.type === "paragraph" && Array.isArray(anchor.content) && anchor.content.length === 0;
    const id = isEmptyParagraph
      ? editor.updateBlock(anchor, placeholder).id
      : editor.insertBlocks([placeholder], anchor, "after")[0].id;

    try {
      const fileId = await uploadFile(file, { teamspaceId: options.teamspaceId ?? null });
      editor.updateBlock(id, { props: { name: file.name, url: `/api/files/${fileId}` } });
    } catch {
      // Leave the placeholder in place; its own panel lets the reader retry.
    }
    anchor = editor.getBlock(id) ?? anchor;
  }
}
