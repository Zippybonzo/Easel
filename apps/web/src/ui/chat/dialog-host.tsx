"use client";

import { useEffect, useState } from "react";
import { ChessRankingsHost } from "./activities/chess-rankings";
import { ManageCategoriesDialog } from "./categories";
import { BrowseChannelsDialog, CreateChannelDialog, NewMessageDialog } from "./dialogs";

/**
 * Easel Chat's workspace-wide dialogs (new channel, new message, browse, categories), opened
 * from anywhere: the sidebar's sections, the chat home, the quick switcher's commands.
 */
export type ChatDialogKind = "channel" | "message" | "browse" | "categories";
/** A dialog, and for a new channel the category it starts in. */
export type ChatDialogRequest = ChatDialogKind | { kind: "channel"; categoryId: string | null };

const EVENT = "easel:chat-dialog";

export function openChatDialog(request: ChatDialogRequest): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: request }));
}

export function ChatDialogHost() {
  const [open, setOpen] = useState<ChatDialogKind | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  useEffect(() => {
    const onOpen = (event: Event) => {
      const request = (event as CustomEvent<ChatDialogRequest>).detail;
      if (typeof request === "string") {
        setCategoryId(null);
        setOpen(request);
      } else {
        setCategoryId(request.categoryId);
        setOpen(request.kind);
      }
    };
    window.addEventListener(EVENT, onOpen);
    return () => window.removeEventListener(EVENT, onOpen);
  }, []);
  const set = (kind: ChatDialogKind) => (o: boolean) => setOpen(o ? kind : null);
  return (
    <>
      <CreateChannelDialog
        open={open === "channel"}
        onOpenChange={set("channel")}
        categoryId={categoryId}
      />
      <NewMessageDialog open={open === "message"} onOpenChange={set("message")} />
      <BrowseChannelsDialog
        open={open === "browse"}
        onOpenChange={set("browse")}
        onCreate={() => {
          setCategoryId(null);
          setOpen("channel");
        }}
      />
      <ManageCategoriesDialog open={open === "categories"} onOpenChange={set("categories")} />
      <ChessRankingsHost />
    </>
  );
}
