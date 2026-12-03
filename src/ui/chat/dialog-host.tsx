"use client";

import { useEffect, useState } from "react";
import { BrowseChannelsDialog, CreateChannelDialog, NewMessageDialog } from "./dialogs";

/**
 * Easel Chat's workspace-wide dialogs (new channel, new message, browse), opened from anywhere:
 * the sidebar's sections, the chat home, the quick switcher's commands.
 */
export type ChatDialogKind = "channel" | "message" | "browse";

const EVENT = "easel:chat-dialog";

export function openChatDialog(kind: ChatDialogKind): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: kind }));
}

export function ChatDialogHost() {
  const [open, setOpen] = useState<ChatDialogKind | null>(null);
  useEffect(() => {
    const onOpen = (event: Event) => setOpen((event as CustomEvent<ChatDialogKind>).detail);
    window.addEventListener(EVENT, onOpen);
    return () => window.removeEventListener(EVENT, onOpen);
  }, []);
  const set = (kind: ChatDialogKind) => (o: boolean) => setOpen(o ? kind : null);
  return (
    <>
      <CreateChannelDialog open={open === "channel"} onOpenChange={set("channel")} />
      <NewMessageDialog open={open === "message"} onOpenChange={set("message")} />
      <BrowseChannelsDialog
        open={open === "browse"}
        onOpenChange={set("browse")}
        onCreate={() => setOpen("channel")}
      />
    </>
  );
}
