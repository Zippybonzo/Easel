import { apiDelete, apiPost } from "@/lib/fetcher";
import { databaseDraft, titleAbove } from "./to-database";

type ToastFn = (
  message: string,
  options?: {
    tone?: "default" | "error" | "success";
    action?: { label: string; onClick: () => void };
  },
) => unknown;

/** Whether the blocks can become a database: one simple table, or two or more plain lines. */
export const canTurnIntoDatabase = (blocks: any[]) => !!databaseDraft(blocks);

/**
 * Replaces a simple table (or a run of lines) with an inline database holding the same rows,
 * where it stood. The database is made first, so a failure leaves the page as it was; Undo
 * puts the blocks back and moves the database to the trash.
 */
export async function turnIntoDatabase(
  editor: any,
  blocks: any[],
  context: { pageId: string | null; toast: ToastFn; title?: string },
): Promise<void> {
  const { pageId, toast } = context;
  if (!pageId || !blocks.length) return;
  let previous: any;
  try {
    previous = editor.getPrevBlock?.(blocks[0].id);
  } catch {}
  const draft = databaseDraft(blocks, context.title || titleAbove(previous));
  if (!draft) return;
  const ids: string[] = blocks.map((block) => block.id);
  const original = JSON.parse(JSON.stringify(blocks));

  let created: { databaseId: string; viewId: string };
  try {
    created = await apiPost(`/api/pages/${pageId}/convert-to-database`, { table: draft });
  } catch (error) {
    toast(error instanceof Error && error.message ? error.message : "Couldn’t make the database", {
      tone: "error",
    });
    return;
  }
  const discard = () => void apiDelete(`/api/pages/${created.databaseId}`).catch(() => {});

  // Someone may have changed the page while the database was being made.
  const present = ids.filter((id) => !!editor.getBlock(id));
  if (!present.length) {
    discard();
    return;
  }
  let insertedId: string | undefined;
  try {
    const { insertedBlocks } = editor.replaceBlocks(present, [
      { type: "childDatabase", props: { databaseId: created.databaseId, viewId: created.viewId } },
    ]);
    insertedId = insertedBlocks?.[0]?.id;
  } catch {
    discard();
    toast("Couldn’t make the database", { tone: "error" });
    return;
  }
  window.dispatchEvent(new Event("easel:sidebar-refresh"));
  toast(
    `Turned into a database with ${draft.rows.length} ${draft.rows.length === 1 ? "row" : "rows"}`,
    {
      action: {
        label: "Undo",
        onClick: () => {
          const block = insertedId ? editor.getBlock(insertedId) : undefined;
          if (block) {
            try {
              editor.replaceBlocks([block.id], original);
            } catch {}
          }
          discard();
          window.dispatchEvent(new Event("easel:sidebar-refresh"));
        },
      },
    },
  );
}
