"use client";

import { desktop } from "@/lib/desktop";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Select, Switch } from "@/ui/inputs";
import type { DesktopSettings, DesktopSettingsInfo } from "@easel/desktop-bridge";
import { useEffect, useState } from "react";
import {
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsSkeleton,
  SettingsTag,
} from "./primitives";

/** Whether this page runs inside a Desktop app new enough to have these settings. */
export const hasDesktopSettings = () => !!desktop()?.settings;

const ZOOMS = [-3, -2, -1, 0, 1, 2, 3, 4].map((level) => ({
  value: String(level),
  label: `${Math.round(100 * 1.2 ** level)}%`,
}));

/**
 * Desktop's own settings (apps/desktop), shown only inside the app. They belong to the computer,
 * not the account: how the app starts, runs in the background, shows unread counts and keeps
 * your signed-in accounts ready. Also where accounts are added, switched and signed out.
 */
export function DesktopSettingsPane() {
  const bridge = desktop()?.settings;
  const [info, setInfo] = useState<DesktopSettingsInfo | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    void bridge.get().then((next) => live && setInfo(next));
    const off = bridge.onChange((next) => setInfo(next));
    return () => {
      live = false;
      off();
    };
  }, [bridge]);

  if (!bridge) return null;
  if (!info) return <SettingsSkeleton rows={5} />;

  const set = (patch: Partial<DesktopSettings>) => {
    setInfo({ ...info, ...patch });
    void bridge.set(patch).then(setInfo);
  };

  return (
    <SettingsPage
      title="Desktop"
      description="How the Easel app behaves on this computer. These follow the computer, not your account."
    >
      <SettingsSection
        title="Accounts"
        description={
          bridge.openAccount
            ? "Stay signed in to several accounts at once. Each one’s workspaces are listed in the workspace menu at the top of the sidebar, and Ctrl/⌘+Alt+1–9 opens them in that order."
            : "Stay signed in to several accounts at once. Flick between them from the avatar in the title bar, or with Ctrl/⌘+Alt+1–9."
        }
        actions={
          <Button size="sm" variant="outline" onClick={() => bridge.addAccount()}>
            Add account
          </Button>
        }
      >
        {info.accounts.map((account) => {
          const current = account.id === info.activeAccountId;
          return (
            <SettingsRow
              key={account.id}
              label={
                <span className="flex items-center gap-2">
                  <Avatar name={account.name} src={account.avatarUrl ?? undefined} size={20} />
                  <span className="truncate">{account.name}</span>
                  {current ? <SettingsTag>This window</SettingsTag> : null}
                  {account.unread && !current ? (
                    <SettingsTag>{account.unread} unread</SettingsTag>
                  ) : null}
                </span>
              }
              description={
                account.expired ? `${account.host} · signed out, sign in again` : account.host
              }
              control={
                <span className="flex items-center gap-1">
                  {current ? null : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => bridge.switchAccount(account.id)}
                    >
                      {account.expired ? "Sign in" : "Switch"}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => bridge.signOutAccount(account.id)}
                  >
                    {account.expired ? "Remove" : "Sign out"}
                  </Button>
                </span>
              }
            />
          );
        })}
        <SettingsRow
          label="Keep other accounts ready"
          description="Loads your other accounts in the background so switching is instant, and their notifications keep arriving. Uses a little more memory."
          control={
            <Switch
              aria-label="Keep other accounts ready"
              checked={info.keepAccountsReady}
              onCheckedChange={(v) => set({ keepAccountsReady: v })}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title="Startup and window">
        {info.launchAtLoginSupported ? (
          <SettingsRow
            label="Open Easel when you log in"
            description="Starts the app with your computer."
            control={
              <Switch
                aria-label="Open Easel when you log in"
                checked={info.launchAtLogin}
                onCheckedChange={(v) => set({ launchAtLogin: v })}
              />
            }
          />
        ) : null}
        <SettingsRow
          label="Keep running in the background"
          description="Closing the window leaves Easel in the tray or dock, so chat notifications still arrive."
          control={
            <Switch
              aria-label="Keep running in the background"
              checked={info.runInBackground}
              onCheckedChange={(v) => set({ runInBackground: v })}
            />
          }
        />
        <SettingsRow
          label="Page zoom"
          description="Also ⌘/Ctrl + and −. Applies to every tab."
          control={
            <Select
              aria-label="Page zoom"
              value={String(info.zoom)}
              onValueChange={(v) => set({ zoom: Number(v) })}
              options={ZOOMS}
            />
          }
        />
        {info.spotlightSupported ? (
          <SettingsRow
            label="Show pages in Spotlight"
            description="Find your pages from Spotlight. The index stays on this Mac."
            control={
              <Switch
                aria-label="Show pages in Spotlight"
                checked={info.spotlight}
                onCheckedChange={(v) => set({ spotlight: v })}
              />
            }
          />
        ) : null}
      </SettingsSection>

      <SettingsSection title="Notifications">
        <SettingsRow
          label="Desktop notifications"
          description="Native notifications for chat messages and mentions while Easel isn't in front."
          control={
            <Switch
              aria-label="Desktop notifications"
              checked={info.notifications}
              onCheckedChange={(v) => set({ notifications: v })}
            />
          }
        />
        <SettingsRow
          label="Unread badge"
          description="Show the unread count on the dock or taskbar icon, across all your accounts."
          control={
            <Switch
              aria-label="Unread badge"
              checked={info.unreadBadge}
              onCheckedChange={(v) => set({ unreadBadge: v })}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title="About">
        <SettingsRow
          label="Easel Desktop"
          description={`Version ${desktop()?.appVersion ?? ""}`}
          control={
            <Button size="sm" variant="outline" onClick={() => bridge.checkForUpdates()}>
              Check for updates
            </Button>
          }
        />
      </SettingsSection>
    </SettingsPage>
  );
}
