"use client";

import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useState } from "react";
import { ConfirmDialog, useAdminAction } from "./confirm";

export function UserControls({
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
        {banned ? (
          <Button variant="outline" onClick={() => setDialog("unban")} disabled={isSelf}>
            Unban
          </Button>
        ) : (
          <Button variant="danger" onClick={() => setDialog("ban")} disabled={isSelf}>
            Ban
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => setDialog("revoke")}
          disabled={isSelf || sessionCount === 0}
        >
          Revoke sessions
        </Button>
        {hasPassword ? (
          <Button variant="outline" onClick={() => setDialog("password")} disabled={isSelf}>
            Remove password
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={dialog === "ban"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Ban user"
        description="They are signed out everywhere and cannot sign in again."
        confirmLabel="Ban"
        destructive
        reasonLabel="Reason"
        onConfirm={send("ban", "User banned")}
      />
      <ConfirmDialog
        open={dialog === "unban"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Unban user"
        confirmLabel="Unban"
        onConfirm={send("unban", "User unbanned")}
      />
      <ConfirmDialog
        open={dialog === "revoke"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Revoke sessions"
        description="They will need to sign in again on every device."
        confirmLabel="Revoke"
        destructive
        onConfirm={send("revoke_sessions", "Sessions revoked")}
      />
      <ConfirmDialog
        open={dialog === "password"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Remove password sign-in"
        description="Their password is deleted and they are signed out everywhere. They can sign in with Discord and set a new one."
        confirmLabel="Remove"
        destructive
        reasonLabel="Reason"
        onConfirm={send("remove_password", "Password removed")}
      />
    </>
  );
}
