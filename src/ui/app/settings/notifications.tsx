"use client";

import { apiPost } from "@/lib/fetcher";
import { Field, Switch } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useState } from "react";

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

export function NotificationSettings({ prefs }: { prefs: any }) {
  const { toast } = useToast();
  const [value, setValue] = useState(prefs);

  const save = async (next: any) => {
    setValue(next);
    await apiPost("/api/notifications/prefs", next);
    toast("Saved");
  };

  return (
    <div>
      <h1 className="mb-2 text-[24px] font-bold">Notifications</h1>
      <p className="mb-6 text-[14px] text-[var(--text-secondary)]">
        Discord messages are batched — you will get at most one every five minutes.
      </p>
      <div className="mb-2 flex text-[12px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
        <span className="flex-1" />
        <span className="w-20 text-center">In app</span>
        <span className="w-20 text-center">Discord</span>
      </div>
      {KINDS.map((kind) => (
        <div key={kind.key} className="flex items-center border-b border-[var(--border)] py-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-medium">{kind.label}</div>
            {kind.description ? (
              <div className="text-[12px] text-[var(--text-secondary)]">{kind.description}</div>
            ) : null}
          </div>
          <span className="flex w-20 justify-center">
            <Switch
              checked={value.inApp?.[kind.key] !== false}
              onCheckedChange={(v) => save({ ...value, inApp: { ...value.inApp, [kind.key]: v } })}
            />
          </span>
          <span className="flex w-20 justify-center">
            <Switch
              checked={!!value.discordDm?.[kind.key]}
              onCheckedChange={(v) =>
                save({ ...value, discordDm: { ...value.discordDm, [kind.key]: v } })
              }
            />
          </span>
        </div>
      ))}
    </div>
  );
}
