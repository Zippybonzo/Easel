import { json, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { workspacePeople } from "@/server/chat/directory";

/** Everyone who can chat in this workspace: for mentions and starting conversations. */
export const GET = route(async () => {
  const ctx = await requireChat();
  return json({ people: await workspacePeople(ctx.workspaceId) });
});
