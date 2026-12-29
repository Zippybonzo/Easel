"use client";

import { clearOfflineDocs } from "@/editor/collab/offline-store";
import { apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { clearChatDrafts } from "@/ui/chat/drafts-storage";
import { forgetPushHere } from "@/ui/chat/notifications";
import { useConfirm } from "@/ui/confirm";
import { clearMailCache } from "@/ui/mail/boot-cache";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import { useWorkspace } from "../providers";
import { ProfilePicture } from "./avatar-picker";
import { DateTimeSettings } from "./date-time";
import { PasswordSettings } from "./password";
import { SettingsRow, SettingsSection } from "./primitives";
import { ThemePicker } from "./theme-picker";

const ROLE_LABEL: Record<string, string> = {
  owner: "Workspace owner",
  admin: "Workspace admin",
  member: "Member",
  guest: "Guest",
};

export function AccountSettings({
  user,
}: {
  user: {
    id: string;
    name: string;
    username: string;
    avatarUrl: string | null;
    email: string | null;
    role: string;
    /** Signs in without Discord, so their name and picture are Easel's to keep. */
    localAccount?: boolean;
  };
}) {
  const { workspace } = useWorkspace();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [leaving, setLeaving] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const leave = async () => {
    const ok = await confirm({
      title: `Leave “${workspace.name}”?`,
      description: "You lose access to this workspace. An admin can let you back in later.",
      confirmLabel: "Leave workspace",
    });
    if (!ok) return;
    setLeaving(true);
    try {
      await apiPost(`/api/me/memberships/${workspace.id}/leave`);
      window.location.assign("/welcome");
    } catch {
      setLeaving(false);
      toast("Could not leave the workspace", { tone: "error" });
    }
  };

  return (
    <>
      <SettingsSection title="Profile">
        <ProfilePicture user={user} editable={!!user.localAccount}>
          <div className="truncate text-[16px] font-semibold leading-6">{user.name}</div>
          <div className="truncate text-[13px] text-[var(--text-secondary)]">
            @{user.username} · {ROLE_LABEL[user.role] ?? user.role}
          </div>
        </ProfilePicture>
        <SettingsRow
          label="Name and picture"
          description={
            user.localAccount
              ? "Your picture shows next to your messages, comments and edits. A square crop of what you upload is kept, 256 pixels across."
              : "You sign in with Discord, so your name and picture come from Discord and refresh each time you sign in."
          }
        />
        {user.email ? <SettingsRow label="Email" description={user.email} /> : null}
      </SettingsSection>

      <SettingsSection title="Account security">
        <PasswordSettings defaultLogin={user.username.toLowerCase().replace(/[^a-z0-9._-]/g, "")} />
      </SettingsSection>

      <SettingsSection title="Session">
        {user.role !== "owner" ? (
          <SettingsRow
            label={`Leave ${workspace.name}`}
            description="You lose access to this workspace. An admin can let you back in later."
            control={
              <Button variant="danger" size="sm" loading={leaving} onClick={() => void leave()}>
                Leave workspace
              </Button>
            }
          />
        ) : null}
        <SettingsRow
          label="Log out"
          description="Sign out of Easel on this device."
          control={
            <Button
              variant="outline"
              size="sm"
              loading={loggingOut}
              onClick={async () => {
                setLoggingOut(true);
                try {
                  // This browser stops getting pushes for whoever is signing out.
                  await forgetPushHere();
                  await apiPost("/api/auth/logout");
                } catch {}
                await clearOfflineDocs().catch(() => {});
                clearChatDrafts();
                clearMailCache();
                window.location.assign("/login");
              }}
            >
              Log out
            </Button>
          }
        />
      </SettingsSection>
    </>
  );
}

export function PreferencesSettings() {
  return (
    <>
      <SettingsSection
        title="Appearance"
        description="Match your device, pick a theme, or make your own. Themes are saved on this device."
      >
        <ThemePicker />
      </SettingsSection>
      <DateTimeSettings />
    </>
  );
}
