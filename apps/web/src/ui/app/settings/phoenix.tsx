"use client";

import { desktop } from "@/lib/desktop";
import { Button } from "@/ui/button";
import type { DesktopPhoenix } from "@easel/desktop-bridge";
import { useEffect, useState } from "react";
import { SettingsPage, SettingsRow, SettingsSection } from "./primitives";

/**
 * Easel Phoenix, when the desktop app this page is in has one to switch to. It says so itself, so
 * this stays null in a browser, in older apps, and until Phoenix's first release.
 */
export function useDesktopPhoenix(open = true): DesktopPhoenix | null {
  const [phoenix, setPhoenix] = useState<DesktopPhoenix | null>(null);
  useEffect(() => {
    const bridge = desktop()?.settings;
    if (!open || !bridge?.switchToPhoenix) return;
    let live = true;
    void bridge.get().then((info) => live && setPhoenix(info.phoenix ?? null));
    const off = bridge.onChange((info) => setPhoenix(info.phoenix ?? null));
    return () => {
      live = false;
      off();
    };
  }, [open]);
  return phoenix;
}

/** Leaves the Electron app for the native one (apps/desktop/src/main/phoenix.ts does the work). */
export function PhoenixSettings({ phoenix }: { phoenix: DesktopPhoenix }) {
  const { state } = phoenix;
  const busy = state.kind === "downloading" || state.kind === "starting";
  return (
    <SettingsPage
      title="Easel Phoenix"
      description="Easel rebuilt as a native app. It looks the same, starts sooner and uses far less memory."
    >
      <SettingsSection title="Switch over">
        <SettingsRow
          label="Use Easel Phoenix on this computer"
          description={
            <span aria-live="polite">
              {state.kind === "downloading"
                ? `Downloading… ${state.percent}%`
                : state.kind === "starting"
                  ? "Starting Phoenix. This window closes once it’s up."
                  : state.kind === "failed"
                    ? state.message
                    : `Easel restarts as Phoenix, on the page you’re on. You stay signed in.${phoenix.installed ? "" : " It downloads first."}`}
            </span>
          }
          control={
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={() => desktop()?.settings?.switchToPhoenix?.()}
            >
              {state.kind === "failed" ? "Try again" : busy ? "Switching…" : "Switch to Phoenix"}
            </Button>
          }
        />
        <SettingsRow
          label="Changing your mind"
          description="This app stays installed. In Phoenix, open Settings, then Phoenix, and choose Switch back."
        />
        {phoenix.version ? (
          <SettingsRow label="Newest version" description={`Phoenix ${phoenix.version}`} />
        ) : null}
      </SettingsSection>
    </SettingsPage>
  );
}
