"use client";

import { ApiError, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Select, Switch } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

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
  { key: "page_shared", label: "Pages shared with you", description: "" },
  {
    key: "access_request",
    label: "Access requests",
    description: "Someone asks for access to your page.",
  },
  { key: "access_granted", label: "Access granted", description: "" },
  {
    key: "form_submission",
    label: "Form responses",
    description: "A new response to a form you own.",
  },
  { key: "date_reminder", label: "Date reminders", description: "" },
  { key: "teamspace_invite", label: "Teamspace invites", description: "" },
  { key: "export_ready", label: "Exports", description: "An export you asked for is ready." },
];

const DM_PRIMARY = ["mention", "date_reminder"];
const OTHER_DM = KINDS.filter((kind) => !DM_PRIMARY.includes(kind.key));

const DIGEST_OPTIONS = [
  { value: "off", label: "Off" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly on Monday" },
];

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
  value: String(hour),
  label: `${hour % 12 === 0 ? 12 : hour % 12}:00 ${hour < 12 ? "AM" : "PM"}`,
}));

const browserZone = (): string | undefined => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
};

function Row({
  title,
  description,
  children,
  indent,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  indent?: boolean;
}) {
  return (
    <div
      className={`flex min-h-[44px] items-center gap-6 border-b border-[var(--border)] py-2 ${indent ? "pl-4" : ""}`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-[14px]">{title}</div>
        {description ? (
          <div className="text-[12px] text-[var(--text-tertiary)]">{description}</div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <div className="mb-1 mt-8 text-[12px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)] first:mt-0">
      {children}
    </div>
  );
}

export function NotificationSettings({ prefs }: { prefs: any }) {
  const { toast } = useToast();
  const [value, setValue] = useState(prefs);
  const [otherOpen, setOtherOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const zone = useRef<string | undefined>(undefined);

  useEffect(() => {
    zone.current = browserZone();
  }, []);

  const save = async (next: any) => {
    setValue(next);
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
      toast("Saved");
    } catch {
      setValue(value);
      toast("Could not save");
    }
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      await apiPost("/api/notifications/test-dm", {});
      toast("Test message sent");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not send the test message");
    } finally {
      setTesting(false);
    }
  };

  const dmEnabled = value.discordDmEnabled === true;
  const digest = value.digest ?? "off";
  const setDm = (key: string, on: boolean) =>
    save({ ...value, discordDm: { ...value.discordDm, [key]: on } });

  return (
    <div>
      <SectionTitle>In app</SectionTitle>
      {KINDS.map((kind) => (
        <Row key={kind.key} title={kind.label} description={kind.description}>
          <Switch
            checked={value.inApp?.[kind.key] !== false}
            onCheckedChange={(v) => save({ ...value, inApp: { ...value.inApp, [kind.key]: v } })}
          />
        </Row>
      ))}

      <SectionTitle>Discord</SectionTitle>
      <Row
        title="Discord direct messages"
        description="Off by default. Easel only messages you when this is on."
      >
        <Switch
          checked={dmEnabled}
          onCheckedChange={(v) => save({ ...value, discordDmEnabled: v })}
        />
      </Row>
      {dmEnabled ? (
        <>
          {KINDS.filter((kind) => DM_PRIMARY.includes(kind.key)).map((kind) => (
            <Row
              key={kind.key}
              indent
              title={kind.key === "date_reminder" ? "Reminders" : kind.label}
              description={
                kind.key === "date_reminder"
                  ? "A date reminder you set is due."
                  : "Sent within five minutes, batched together."
              }
            >
              <Switch
                checked={value.discordDm?.[kind.key] === true}
                onCheckedChange={(v) => setDm(kind.key, v)}
              />
            </Row>
          ))}
          <Row indent title="Digest" description="One message with what you have not read yet.">
            <Select
              value={digest}
              onValueChange={(v) => save({ ...value, digest: v })}
              options={DIGEST_OPTIONS}
            />
          </Row>
          {digest !== "off" ? (
            <Row indent title="Send at" description="In your local time.">
              <Select
                value={String(value.digestHour ?? 9)}
                onValueChange={(v) => save({ ...value, digestHour: Number(v) })}
                options={HOUR_OPTIONS}
              />
            </Row>
          ) : null}
          <div className="border-b border-[var(--border)] py-1">
            <button
              type="button"
              onClick={() => setOtherOpen((open) => !open)}
              className="easel-hover flex h-8 w-full items-center gap-1 rounded-[8px] pl-3 text-left text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              aria-expanded={otherOpen}
            >
              <ChevronRight
                size={14}
                className={`transition-transform duration-150 ${otherOpen ? "rotate-90" : ""}`}
              />
              Other
            </button>
            {otherOpen
              ? OTHER_DM.map((kind) => (
                  <Row key={kind.key} indent title={kind.label} description={kind.description}>
                    <Switch
                      checked={value.discordDm?.[kind.key] === true}
                      onCheckedChange={(v) => setDm(kind.key, v)}
                    />
                  </Row>
                ))
              : null}
          </div>
          <Row
            indent
            title="Send test message"
            description="Check that Easel can message you on Discord."
          >
            <Button variant="outline" size="sm" onClick={sendTest} disabled={testing}>
              Send test DM
            </Button>
          </Row>
        </>
      ) : null}
    </div>
  );
}
