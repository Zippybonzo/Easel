import { ChatScreen } from "@/ui/chat/chat-screen";

export const metadata = { title: "Easel Chat" };

/** Easel Chat. Everything here is drawn by the client (see src/ui/chat). */
export default async function ChatRoute({ params }: { params: Promise<{ path?: string[] }> }) {
  const { path } = await params;
  return <ChatScreen path={path ?? []} />;
}
