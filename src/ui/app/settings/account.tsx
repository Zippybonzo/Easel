"use client";

import { clearOfflineDocs } from "@/editor/collab/offline-store";
import { apiPost } from "@/lib/fetcher";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Field, Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import { CalendarFeedsList } from "../../calendar/feeds-list";
import { useTheme, useWorkspace } from "../providers";
import { ApiTokens } from "./api-tokens";
import { PasswordSettings } from "./password";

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
  const { theme, setTheme } = useTheme();
  const { workspace } = useWorkspace();
  const { toast } = useToast();
  const [confirmLeave, setConfirmLeave] = useState(false);

  return (
    <div>
      <section className="mb-8">
        <div className="flex items-center gap-4">
          <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={64} />
          <div>
            <div className="text-[16px] font-medium">{user.name}</div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              @{user.username} · {user.role}
            </div>
            {user.email ? (
              <div className="text-[13px] text-[var(--text-tertiary)]">{user.email}</div>
            ) : null}
          </div>
        </div>
        <p className="mt-3 text-[13px] text-[var(--text-tertiary)]">
          If you sign in with Discord, your name and avatar come from Discord and refresh each time.
        </p>
      </section>

      <section className="mb-8 border-t border-[var(--border)] pt-4">
        <h2 className="mb-2 text-[15px] font-semibold">Appearance</h2>
        <Field label="Theme" description="Match your system, or pick one.">
          <Select
            className="border border-[var(--border-strong)]"
            value={theme}
            onValueChange={(v) => setTheme(v as any)}
            options={[
              { value: "system", label: "Use system setting" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
          />
        </Field>
      </section>

      <section className="mb-8 border-t border-[var(--border)] pt-4">
        <h2 className="mb-2 text-[15px] font-semibold">Password sign-in</h2>
        <PasswordSettings defaultLogin={user.username.toLowerCase().replace(/[^a-z0-9._-]/g, "")} />
      </section>

      <section className="mb-8 border-t border-[var(--border)] pt-4">
        <h2 className="mb-2 text-[15px] font-semibold">Integrations</h2>
        <ApiTokens />
      </section>

      <section className="mb-8 border-t border-[var(--border)] pt-4">
        <h2 className="mb-2 text-[15px] font-semibold">Calendar links</h2>
        <CalendarFeedsList />
      </section>

      {user.role !== "owner" ? (
        <section className="mb-8 border-t border-[var(--border)] pt-4">
          <h2 className="mb-1 text-[15px] font-semibold">Leave {workspace.name}</h2>
          <p className="mb-2 text-[13px] text-[var(--text-secondary)]">
            You will lose access to this workspace. An admin can let you back in later.
          </p>
          {confirmLeave ? (
            <div className="flex items-center gap-2">
              <Button
                variant="dangerFill"
                size="sm"
                onClick={async () => {
                  try {
                    await apiPost(`/api/me/memberships/${workspace.id}/leave`);
                    window.location.assign("/welcome");
                  } catch {
                    toast("Could not leave the workspace", { tone: "error" });
                  }
                }}
              >
                Leave workspace
              </Button>
              <Button variant="subtle" size="sm" onClick={() => setConfirmLeave(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button variant="danger" size="sm" onClick={() => setConfirmLeave(true)}>
              Leave workspace
            </Button>
          )}
        </section>
      ) : null}

      <section className="border-t border-[var(--border)] pt-4">
        <Button
          variant="danger"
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
      </section>
    </div>
  );
}
