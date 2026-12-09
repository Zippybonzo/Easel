"use client";

import { clearOfflineDocs } from "@/editor/collab/offline-store";
import { apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { clearChatDrafts } from "@/ui/chat/drafts-storage";
import { forgetPushHere } from "@/ui/chat/notifications";
import { useConfirm } from "@/ui/confirm";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import { type Theme, useTheme, useWorkspace } from "../providers";
import { ProfilePicture } from "./avatar-picker";
import { DateTimeSettings } from "./date-time";
import { PasswordSettings } from "./password";
import { SettingsRow, SettingsSection } from "./primitives";

const SWATCHES: Record<Theme, string> = {
  light: "#ffffff",
  dark: "#191919",
  amoled: "#000000",
  system: "linear-gradient(135deg, #ffffff 50%, #191919 50%)",
};

const ROLE_LABEL: Record<string, string> = {
  owner: "Workspace owner",
  admin: "Workspace admin",
  member: "Member",
  guest: "Guest",
};

/** A fixed-colour chip, so each option previews its own theme whichever one is active. */
function ThemeOption({ theme, children }: { theme: Theme; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span
        aria-hidden
        className="h-3.5 w-3.5 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgba(128,128,128,0.5)]"
        style={{ background: SWATCHES[theme] }}
      />
      {children}
    </span>
  );
}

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
  const { preference, setTheme } = useTheme();
  return (
    <>
      <PreferencesAppearance preference={preference} setTheme={setTheme} />
      <DateTimeSettings />
    </>
  );
}

function PreferencesAppearance({
  preference,
  setTheme,
}: {
  preference: Theme;
  setTheme: (theme: Theme) => void;
}) {
  return (
    <SettingsSection title="Appearance">
      <SettingsRow
        label="Theme"
        description="Match your device, or pick one. AMOLED uses true black for OLED screens."
        control={
          <Select
            value={preference}
            onValueChange={(v) => setTheme(v as Theme)}
            options={[
              {
                value: "system",
                label: <ThemeOption theme="system">Use system setting</ThemeOption>,
              },
              { value: "light", label: <ThemeOption theme="light">Light</ThemeOption> },
              { value: "dark", label: <ThemeOption theme="dark">Dark</ThemeOption> },
              { value: "amoled", label: <ThemeOption theme="amoled">AMOLED</ThemeOption> },
            ]}
          />
        }
      />
    </SettingsSection>
  );
}
