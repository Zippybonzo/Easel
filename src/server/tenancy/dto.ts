import type { WorkspaceRecord } from "./workspaces";

export const publicWorkspace = (ws: WorkspaceRecord, admin: boolean) => ({
  id: ws.id,
  name: ws.name,
  slug: ws.slug,
  iconFileId: ws.iconFileId,
  settingsJson: ws.settingsJson,
  status: ws.status,
  discordGuildId: ws.discordGuildId,
  discordGuildName: ws.discordGuildName,
  discordGuildIcon: ws.discordGuildIcon,
  discordWebhookConfigured: admin ? !!ws.discordWebhookUrl : undefined,
  lastSyncAt: admin ? ws.lastSyncAt : undefined,
});
