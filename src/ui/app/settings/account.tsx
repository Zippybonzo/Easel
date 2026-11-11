"use client";

import { clearOfflineDocs } from "@/editor/collab/offline-store";
import { apiPost } from "@/lib/fetcher";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import { type Theme, useTheme, useWorkspace } from "../providers";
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
  };
}) {
  const { workspace } = useWorkspace();
  const { toast } = useToast();
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaving, setLeaving] = useState(false);

  return (
    <>
      <SettingsSection title="Profile">
        <div className="flex items-center gap-4 py-3" data-settings-row>
          <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={56} />
          <div className="min-w-0">
            <div className="truncate text-[15px] font-medium">{user.name}</div>
            <div className="truncate text-[13px] text-[var(--text-secondary)]">
              @{user.username} · {ROLE_LABEL[user.role] ?? user.role}
            </div>
          </div>
        </div>
        <SettingsRow
          label="Name and avatar"
          description="If you sign in with Discord, your name and avatar come from Discord and refresh each time you sign in."
        />
        {user.email ? <SettingsRow label="Email" description={user.email} /> : null}
      </SettingsSection>

      <SettingsSection title="Account security">
        <PasswordSettings defaultLogin={user.username.toLowerCase().replace(/[^a-z0-9._-]/g, "")} />
      </SettingsSection>

      <SettingsSection title="Support">
        {user.role !== "owner" ? (
          <SettingsRow
            label={`Leave ${workspace.name}`}
            description="You lose access to this workspace. An admin can let you back in later."
            danger
            control={
              confirmLeave ? (
                <>
                  <Button variant="subtle" size="sm" onClick={() => setConfirmLeave(false)}>
                    Cancel
                  </Button>
                  <Button
                    variant="dangerFill"
                    size="sm"
                    loading={leaving}
                    onClick={async () => {
                      setLeaving(true);
                      try {
                        await apiPost(`/api/me/memberships/${workspace.id}/leave`);
                        window.location.assign("/welcome");
                      } catch {
                        setLeaving(false);
                        toast("Could not leave the workspace", { tone: "error" });
                      }
                    }}
                  >
                    Leave
                  </Button>
                </>
              ) : (
                <Button variant="outline" size="sm" onClick={() => setConfirmLeave(true)}>
                  Leave workspace
                </Button>
              )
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
              onClick={async () => {
                try {
                  await apiPost("/api/auth/logout");
                } catch {}
                await clearOfflineDocs().catch(() => {});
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
