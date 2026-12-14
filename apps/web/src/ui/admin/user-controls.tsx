"use client";

import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Switch } from "@/ui/inputs";
import { useState } from "react";
import { useAdminCan } from "./access";
import { ConfirmDialog, useAdminAction } from "./confirm";

export function UserControls(props: React.ComponentProps<typeof UserControlsInner>) {
  return useAdminCan("users.write") ? <UserControlsInner {...props} /> : null;
}

function UserControlsInner({
  id,
  banned,
  sessionCount,
  isSelf,
  hasPassword,
}: { id: string; banned: boolean; sessionCount: number; isSelf: boolean; hasPassword: boolean }) {
  const act = useAdminAction();
  const [dialog, setDialog] = useState<null | "ban" | "unban" | "revoke" | "password">(null);
  const send = (action: string, done: string) => async (reason: string) => {
    await act(
      () =>
        api(`/api/admin/users/${id}`, {
          method: "POST",
          json: { action, reason: reason || undefined },
        }),
      done,
    );
  };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={() => setDialog("revoke")}
          disabled={isSelf || sessionCount === 0}
        >
          Sign out everywhere
        </Button>
        {hasPassword ? (
          <Button variant="outline" onClick={() => setDialog("password")} disabled={isSelf}>
            Remove password
          </Button>
        ) : null}
        {banned ? (
          <Button variant="outline" onClick={() => setDialog("unban")} disabled={isSelf}>
            Unban user
          </Button>
        ) : (
          <Button variant="danger" onClick={() => setDialog("ban")} disabled={isSelf}>
            Ban user
          </Button>
        )}
      </div>
      {isSelf ? (
        <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
          This is your own account, so these actions are turned off.
        </p>
      ) : null}
      <ConfirmDialog
        open={dialog === "ban"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Ban this user?"
        description="They are signed out everywhere and cannot sign in again until they are unbanned."
        confirmLabel="Ban user"
        destructive
        reasonLabel="Reason"
        onConfirm={send("ban", "User banned")}
      />
      <ConfirmDialog
        open={dialog === "unban"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Unban this user?"
        description="They can sign in again straight away."
        confirmLabel="Unban user"
        onConfirm={send("unban", "User unbanned")}
      />
      <ConfirmDialog
        open={dialog === "revoke"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Sign this user out everywhere?"
        description="Every session ends, so they need to sign in again on each device."
        confirmLabel="Sign out everywhere"
        destructive
        onConfirm={send("revoke_sessions", "Signed out everywhere")}
      />
      <ConfirmDialog
        open={dialog === "password"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Remove password sign-in?"
        description="Their password is deleted and they’re signed out everywhere. They can sign in with Discord and set a new one."
        confirmLabel="Remove password"
        destructive
        reasonLabel="Reason"
        onConfirm={send("remove_password", "Password removed")}
      />
    </>
  );
}

/**
 * The per-person platform authorisation for Mail: addresses are permanent, unless a platform
 * admin lets this person release their own.
 */
export function MailAddressPermission({ id, allowed }: { id: string; allowed: boolean }) {
  const act = useAdminAction();
  const canWrite = useAdminCan("mail.write");
  const [on, setOn] = useState(allowed);
  const [busy, setBusy] = useState(false);
  const change = async (next: boolean) => {
    setBusy(true);
    setOn(next);
    try {
      await act(
        () =>
          api(`/api/admin/mail/users/${id}`, {
            method: "PATCH",
            json: { manageAddresses: next },
          }),
        next ? "They can release their own addresses" : "Their addresses are permanent again",
      );
    } catch {
      setOn(!next);
    } finally {
      setBusy(false);
    }
  };
  return (
    <label className="flex items-start gap-3">
      <span className="mt-[3px]">
        <Switch
          checked={on}
          onCheckedChange={(v) => void change(v)}
          disabled={busy || !canWrite}
          aria-label="Can release their own mail addresses"
        />
      </span>
      <span className="min-w-0">
        <span className="block text-[14px] font-medium">Can release their own mail addresses</span>
        <span className="block text-[13px] text-[var(--text-secondary)] [text-wrap:pretty]">
          Off by default: once approved, an address is theirs for good and only a platform admin can
          let it go.
        </span>
      </span>
    </label>
  );
}
