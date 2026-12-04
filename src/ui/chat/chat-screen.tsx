"use client";

import { isId } from "@/lib/ids";
import { useWorkspace } from "@/ui/app/providers";
import { ChatHome } from "./chat-home";
import { ChatNotificationPrompt } from "./notifications";
import { RoomView } from "./room-view";
import { ChatSearchScreen } from "./search-screen";
import { useOptionalChat } from "./store";

/**
 * /w/[slug]/chat, /w/[slug]/chat/search, /w/[slug]/chat/[roomId] and
 * /w/[slug]/chat/[roomId]/[messageId]. One client
 * screen, so moving between rooms keeps the store, the composer drafts and the open stream.
 */
export function ChatScreen({ path }: { path: string[] }) {
  const chat = useOptionalChat();
  const { user } = useWorkspace();
  const [roomId, messageId] = path;
  if (!chat?.enabled)
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-[14px] text-[var(--text-secondary)]">
        {chat?.chatOff
          ? "Easel Chat is turned off in this workspace. An admin can turn it back on in Settings."
          : "Easel Chat is for this workspace’s members."}
      </div>
    );
  return (
    <div className="easel-chat h-[calc(100dvh-var(--topbar-height)-var(--easel-banner-height,0px))] min-h-0">
      {roomId === "search" ? (
        <ChatSearchScreen />
      ) : roomId && isId(roomId) ? (
        <RoomView
          key={roomId}
          roomId={roomId}
          focusId={messageId && isId(messageId) ? messageId : null}
        />
      ) : (
        <ChatHome />
      )}
      <ChatNotificationPrompt userId={user.id} />
    </div>
  );
}
