"use client";

import { viewerTimezone } from "@/database/properties/date";
import { cn } from "@/lib/cn";
import { desktop } from "@/lib/desktop";
import { ApiError, apiGet, apiPost } from "@/lib/fetcher";
import { useOptionalWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import {
  disableNotifications,
  enableNotifications,
  notificationsOnHere,
  notificationsSupported,
  setDndUntil,
} from "@/ui/chat/notifications";
import { ChevronRight } from "@/ui/icons";
import { Select, Switch } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useRef, useState } from "react";
import { SettingsRow, SettingsSection } from "./primitives";

const KINDS: { key: string; label: string; description: string }[] = [
  {
    key: "mention",
    label: "Mentions",
    description: "Someone @-mentions you in a page or comment.",
  },
  {
    key: "comment_reply",
    label: "Comment replies",
    description: "A reply on a thread you are in.",
  },
  { key: "assigned", label: "Assignments", description: "You are added to a person property." },
  {
    key: "page_shared",
    label: "Pages shared with you",
    description: "Someone gives you access to a page.",
  },
  {
    key: "access_request",
    label: "Access requests",
    description: "Someone asks for a page you can share, or to join your teamspace.",
  },
  {
    key: "access_granted",
    label: "Access granted",
    description: "Your request for access to a page is approved.",
  },
  {
    key: "form_submission",
    label: "Form responses",
    description: "A new response to a form you own.",
  },
  { key: "date_reminder", label: "Date reminders", description: "A reminder you set is due." },
  {
    key: "teamspace_invite",
    label: "Teamspace invites",
    description: "Someone invites you to a teamspace.",
  },
  { key: "export_ready", label: "Exports", description: "An export you asked for is ready." },
  {
    key: "workspace_approved",
    label: "Workspace requests approved",
    description: "A workspace you asked for is ready.",
  },
  {
    key: "workspace_declined",
    label: "Workspace requests declined",
    description: "A workspace you asked for was turned down.",
  },
  {
    key: "theme_promo",
    label: "Seasonal themes",
    description: "A heads-up when a limited-time theme is available.",
  },
];

/** Only for platform admins, who are the ones asked. */
const ADMIN_KINDS: typeof KINDS = [
  {
    key: "workspace_request",
    label: "New workspace requests",
    description: "Someone asks for a workspace and it needs an admin to answer.",
  },
];

/** Kinds that only ever show in the inbox, never as a Discord message. */
const IN_APP_ONLY = new Set([
  "workspace_request",
  "workspace_approved",
  "workspace_declined",
  "theme_promo",
]);

const DM_PRIMARY = ["mention", "date_reminder"];
const OTHER_DM = KINDS.filter(
  (kind) => !DM_PRIMARY.includes(kind.key) && !IN_APP_ONLY.has(kind.key),
);

/** "Until I turn it off" (matches DND_FOREVER on the server). */
const DND_FOREVER = "9999-12-31T00:00:00.000Z";

const DND_OPTIONS = [
  { value: "off", label: "Off" },
  { value: "30", label: "For 30 minutes" },
  { value: "60", label: "For 1 hour" },
  { value: "120", label: "For 2 hours" },
  { value: "480", label: "For 8 hours" },
  { value: "tomorrow", label: "Until tomorrow morning" },
  { value: "forever", label: "Until I turn it off" },
];

/** When a do not disturb choice ends. Tomorrow morning is 9:00 local time. */
function dndEnd(choice: string): string | null {
  if (choice === "off") return null;
  if (choice === "forever") return DND_FOREVER;
  if (choice === "tomorrow") {
    const at = new Date();
    at.setDate(at.getDate() + 1);
    at.setHours(9, 0, 0, 0);
    return at.toISOString();
  }
  return new Date(Date.now() + Number(choice) * 60_000).toISOString();
}

function dndLabel(until: string | null | undefined): string {
  if (!until || Date.parse(until) <= Date.now()) return "Off";
  if (until === DND_FOREVER) return "On until you turn it off";
  const at = new Date(until);
  const sameDay = at.toDateString() === new Date().toDateString();
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return sameDay
    ? `On until ${time}`
    : `On until ${at.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
}

type DeviceState = "unsupported" | "blocked" | "on" | "off";
const deviceState = (): DeviceState =>
  !notificationsSupported()
    ? "unsupported"
    : !desktop() && Notification.permission === "denied"
      ? "blocked"
      : notificationsOnHere()
        ? "on"
        : "off";

/**
 * Do not disturb, and whether this browser shows notifications (Easel Chat's mentions and
 * messages, with Easel open or closed).
 */
function DndAndDevice({ initial }: { initial: string | null | undefined }) {
  const { toast } = useToast();
  const userId = useOptionalWorkspace()?.user.id ?? null;
  const [until, setUntil] = useState<string | null>(initial ?? null);
  const [device, setDevice] = useState<DeviceState>("off");
  const [busy, setBusy] = useState(false);
  // Read once mounted: the browser's answer isn't known on the server.
  useEffect(() => setDevice(deviceState()), []);
  useEffect(() => setDndUntil(until), [until]);
  const active = !!until && Date.parse(until) > Date.now();

  const saveDnd = async (choice: string) => {
    const next = dndEnd(choice);
    const before = until;
    setUntil(next);
    try {
      await apiPost("/api/notifications/prefs", { dndUntil: next });
    } catch (error) {
      setUntil(before);
      toast(error instanceof ApiError ? error.message : "Could not save", { tone: "error" });
    }
  };

  const setHere = async (on: boolean) => {
    if (!userId) return;
    setBusy(true);
    try {
      if (on) {
        const answer = await enableNotifications(userId);
        if (answer === "denied")
          toast("Your browser blocked notifications. Allow them in its site settings.", {
            tone: "error",
          });
      } else await disableNotifications(userId);
    } finally {
      setDevice(deviceState());
      setBusy(false);
    }
  };

  return (
    <SettingsSection
      title="Do not disturb and this device"
      description="Mentions and messages in Easel Chat."
    >
      <SettingsRow
        label="Do not disturb"
        description={
          active
            ? `${dndLabel(until)}. No toasts, desktop notifications or Discord messages until then.`
            : "Pause toasts, desktop notifications and Discord messages for a while."
        }
        control={
          <Select
            value={active ? "on" : "off"}
            onValueChange={saveDnd}
            options={
              active
                ? [
                    { value: "on", label: until === DND_FOREVER ? "On" : dndLabel(until) },
                    ...DND_OPTIONS.filter((o) => o.value !== "off"),
                    { value: "off", label: "Turn off" },
                  ]
                : DND_OPTIONS
            }
            aria-label="Do not disturb"
          />
        }
      />
      <SettingsRow
        label="Notifications on this device"
        description={
          device === "unsupported"
            ? "This browser can’t show notifications."
            : device === "blocked"
              ? "Blocked in this browser. Allow notifications for Easel in its site settings."
              : "Mentions and messages, even when Easel isn’t open. Just for this browser."
        }
        htmlFor="notify-device"
        control={
          <Switch
            id="notify-device"
            checked={device === "on"}
            disabled={busy || !userId || device === "unsupported" || device === "blocked"}
            onCheckedChange={setHere}
          />
        }
      />
    </SettingsSection>
  );
}

const DIGEST_OPTIONS = [
  { value: "off", label: "Off" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly on Monday" },
];

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
  value: String(hour),
  label: `${hour % 12 === 0 ? 12 : hour % 12}:00 ${hour < 12 ? "AM" : "PM"}`,
}));

/** The zone the digest hour is in: the person's own (Settings > Preferences), else the browser's. */
const browserZone = (): string | undefined => viewerTimezone() || undefined;

export function NotificationSettings({ prefs }: { prefs: any }) {
  const { toast } = useToast();
  const [value, setValue] = useState(prefs);
  const [otherOpen, setOtherOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const zone = useRef<string | undefined>(undefined);
  const [platformAdmin, setPlatformAdmin] = useState(false);

  useEffect(() => {
    zone.current = browserZone();
    // New workspace requests only reach platform admins, so only they see that switch.
    apiGet<{ platformAdmin?: boolean }>("/api/onboarding/status")
      .then((r) => setPlatformAdmin(!!r.platformAdmin))
      .catch(() => {});
    return () => clearTimeout(savedTimer.current);
  }, []);

  const save = async (next: any) => {
    setValue(next);
    const before = value;
    const timezone = zone.current ?? browserZone();
    try {
      await apiPost("/api/notifications/prefs", {
        inApp: next.inApp,
        discordDm: next.discordDm,
        discordDmEnabled: next.discordDmEnabled === true,
        digest: next.digest ?? "off",
        digestHour: next.digestHour ?? 9,
        ...(timezone ? { timezone } : {}),
      });
      // A toggle is its own confirmation; a quiet note beside the page says it stuck.
      clearTimeout(savedTimer.current);
      setSaved(true);
      savedTimer.current = setTimeout(() => setSaved(false), 1800);
    } catch (error) {
      setValue(before);
      toast(error instanceof ApiError ? error.message : "Could not save", { tone: "error" });
    }
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      await apiPost("/api/notifications/test-dm", {});
      toast("Test message sent");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not send the test message", {
        tone: "error",
      });
    } finally {
      setTesting(false);
    }
  };

  const dmEnabled = value.discordDmEnabled === true;
  const digest = value.digest ?? "off";
  const setDm = (key: string, on: boolean) =>
    save({ ...value, discordDm: { ...value.discordDm, [key]: on } });

  return (
    <>
      <div role="status" className="pointer-events-none sticky top-2 z-10 flex h-0 justify-end">
        <span
          className={cn(
            "rounded-full bg-[var(--bg-primary)] px-2 py-0.5 text-[12px] text-[var(--text-secondary)] shadow-[var(--shadow-popover)] transition-[opacity,translate] ease-(--ease-out)",
            saved
              ? "translate-y-0 opacity-100 duration-(--dur-pop-in)"
              : "-translate-y-0.5 opacity-0 duration-(--dur-fade)",
          )}
        >
          {saved ? "Saved" : null}
        </span>
      </div>
      <DndAndDevice initial={prefs.dndUntil} />
      <SettingsSection title="In Easel" description="What shows up in your inbox.">
        {(platformAdmin ? [...KINDS, ...ADMIN_KINDS] : KINDS).map((kind) => (
          <SettingsRow
            key={kind.key}
            label={kind.label}
            description={kind.description || undefined}
            htmlFor={`notify-app-${kind.key}`}
            control={
              <Switch
                id={`notify-app-${kind.key}`}
                checked={value.inApp?.[kind.key] !== false}
                onCheckedChange={(v) =>
                  save({ ...value, inApp: { ...value.inApp, [kind.key]: v } })
                }
              />
            }
          />
        ))}
      </SettingsSection>

      <SettingsSection title="Discord" description="Direct messages from the Easel bot.">
        <SettingsRow
          label="Discord direct messages"
          description="Off by default. Easel only messages you when this is on."
          htmlFor="notify-dm-enabled"
          control={
            <Switch
              id="notify-dm-enabled"
              checked={dmEnabled}
              onCheckedChange={(v) => save({ ...value, discordDmEnabled: v })}
            />
          }
        />
        {dmEnabled ? (
          <>
            {KINDS.filter((kind) => DM_PRIMARY.includes(kind.key)).map((kind) => (
              <SettingsRow
                key={kind.key}
                label={kind.key === "date_reminder" ? "Reminders" : kind.label}
                description={
                  kind.key === "date_reminder"
                    ? "A date reminder you set is due."
                    : "Sent within five minutes, batched together."
                }
                htmlFor={`notify-dm-${kind.key}`}
                control={
                  <Switch
                    id={`notify-dm-${kind.key}`}
                    checked={value.discordDm?.[kind.key] === true}
                    onCheckedChange={(v) => setDm(kind.key, v)}
                  />
                }
              />
            ))}
            <SettingsRow
              label="Digest"
              description="One message with what you have not read yet."
              control={
                <Select
                  value={digest}
                  onValueChange={(v) => save({ ...value, digest: v })}
                  options={DIGEST_OPTIONS}
                />
              }
            />
            {digest !== "off" ? (
              <SettingsRow
                label="Send at"
                description="In your local time."
                control={
                  <Select
                    value={String(value.digestHour ?? 9)}
                    onValueChange={(v) => save({ ...value, digestHour: Number(v) })}
                    options={HOUR_OPTIONS}
                  />
                }
              />
            ) : null}
            <div className="py-1.5">
              <button
                type="button"
                onClick={() => setOtherOpen((open) => !open)}
                className="easel-hover -ml-2 flex h-7 items-center gap-1 rounded-[6px] px-2 text-left text-[14px] font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] active:bg-[var(--bg-active)]"
                aria-expanded={otherOpen}
              >
                <ChevronRight size={14} className="easel-chevron" data-open={otherOpen} />
                Other notifications
              </button>
            </div>
            {otherOpen
              ? OTHER_DM.map((kind) => (
                  <SettingsRow
                    key={kind.key}
                    label={kind.label}
                    description={kind.description || undefined}
                    htmlFor={`notify-dm-${kind.key}`}
                    control={
                      <Switch
                        id={`notify-dm-${kind.key}`}
                        checked={value.discordDm?.[kind.key] === true}
                        onCheckedChange={(v) => setDm(kind.key, v)}
                      />
                    }
                  />
                ))
              : null}
            <SettingsRow
              label="Send a test message"
              description="Check that Easel can message you on Discord."
              control={
                <Button variant="outline" size="sm" onClick={sendTest} loading={testing}>
                  Send test
                </Button>
              }
            />
          </>
        ) : null}
      </SettingsSection>
    </>
  );
}
