import {
  type ContextMenuParams,
  Menu,
  type MenuItemConstructorOptions,
  type WebContents,
  app,
  clipboard,
  shell,
} from "electron";
import { isExternalUrl, pathOnServer } from "./urls";

/**
 * The fallback right-click menu. Easel draws its own menus almost everywhere (blocks, rows,
 * the sidebar), and those never reach here; this covers what a browser would: text fields,
 * selections, links, images and spelling.
 */
export function pageContextMenu(
  contents: WebContents,
  params: ContextMenuParams,
  origin: string,
  openInTab: (path: string) => void,
): void {
  const items: MenuItemConstructorOptions[] = [];
  const group = (more: MenuItemConstructorOptions[]) => {
    if (!more.length) return;
    if (items.length) items.push({ type: "separator" });
    items.push(...more);
  };

  if (params.misspelledWord) {
    group([
      ...params.dictionarySuggestions.slice(0, 5).map((word) => ({
        label: word,
        click: () => contents.replaceMisspelling(word),
      })),
      {
        label: "Add to dictionary",
        click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      },
    ]);
  }

  if (params.linkURL) {
    const path = pathOnServer(params.linkURL, origin);
    const link: MenuItemConstructorOptions[] = [];
    if (path !== null) link.push({ label: "Open link in new tab", click: () => openInTab(path) });
    // Only web and mail links go to the system's handlers; anything else isn't offered.
    else if (isExternalUrl(params.linkURL))
      link.push({
        label: "Open link in browser",
        click: () => void shell.openExternal(params.linkURL),
      });
    link.push({ label: "Copy link", click: () => clipboard.writeText(params.linkURL) });
    group(link);
  }

  if (params.mediaType === "image" && params.srcURL) {
    group([
      { label: "Copy image", click: () => contents.copyImageAt(params.x, params.y) },
      { label: "Save image as…", click: () => contents.downloadURL(params.srcURL) },
    ]);
  }

  if (params.isEditable) {
    group([
      { role: "undo", enabled: params.editFlags.canUndo },
      { role: "redo", enabled: params.editFlags.canRedo },
      { type: "separator" },
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
      { role: "pasteAndMatchStyle", enabled: params.editFlags.canPaste },
      { role: "selectAll", enabled: params.editFlags.canSelectAll },
    ]);
  } else if (params.selectionText.trim()) {
    group([{ role: "copy" }]);
  }

  if (!app.isPackaged)
    group([{ label: "Inspect", click: () => contents.inspectElement(params.x, params.y) }]);

  if (!items.length) return;
  Menu.buildFromTemplate(items).popup();
}
