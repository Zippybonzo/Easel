import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { json, timestamps } from "./_shared";

export type NotificationKind =
  | "mention"
  | "comment_reply"
  | "assigned"
  | "page_shared"
  | "access_request"
  | "access_granted"
  | "form_submission"
  | "date_reminder"
  | "teamspace_invite"
  | "export_ready"
  | "verification_expired"
  | "automation"
  | "agent_message";

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    kind: text("kind").$type<NotificationKind>().notNull(),
    payloadJson: json<Record<string, any>>("payload_json").notNull(),
    pageId: text("page_id"),
    actorId: text("actor_id"),
    readAt: text("read_at"),
    workspaceId: text("workspace_id"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("notifications_user_idx").on(t.userId, t.readAt, t.createdAt),
    index("notifications_user_ws_idx").on(t.userId, t.workspaceId, t.readAt, t.createdAt),
  ],
);

/** Web Push subscriptions (drizzle/0041): one per browser that turned notifications on. */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    endpoint: text("endpoint").primaryKey(),
    userId: text("user_id").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    ...timestamps,
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

export type NotificationPrefs = {
  inApp: Record<string, boolean>;
  discordDm: Record<string, boolean>;
  discordDmEnabled?: boolean;
  discordUserId?: string;
  digest?: "off" | "daily" | "weekly";
  digestHour?: number;
  timezone?: string;
  lastDigestAt?: string;
  /** Do not disturb until this time (ISO). Chat toasts, desktop, push and Discord DMs wait. */
  dndUntil?: string | null;
};

export const notificationPrefs = sqliteTable("notification_prefs", {
  userId: text("user_id").primaryKey(),
  prefsJson: json<NotificationPrefs>("prefs_json").notNull(),
  ...timestamps,
});

export type PlatformNotificationKind =
  | "workspace_request"
  | "workspace_approved"
  | "workspace_declined"
  | "theme_promo";

/**
 * Notifications about the platform rather than a workspace (a workspace request and its answer).
 * Kept apart from `notifications`, whose `workspace_id` is required once tenancy is enforced, so
 * they reach people with no workspace and show in every workspace's Inbox.
 */
export const platformNotifications = sqliteTable(
  "platform_notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    kind: text("kind").$type<PlatformNotificationKind>().notNull(),
    payloadJson: json<Record<string, any>>("payload_json").notNull(),
    actorId: text("actor_id"),
    readAt: text("read_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("platform_notifications_user_idx").on(t.userId, t.readAt, t.createdAt)],
);
