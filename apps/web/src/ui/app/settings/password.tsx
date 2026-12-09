"use client";

import { api, apiGet, apiPut } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { PanelError } from "@/ui/panel-error";
import { Input } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { SettingsRow, SettingsSkeleton } from "./primitives";

type Credential = { login: string; lastLoginAt: string | null } | null;

export function PasswordSettings({ defaultLogin }: { defaultLogin: string }) {
  const { toast } = useToast();
  const [credential, setCredential] = useState<Credential | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [login, setLogin] = useState(defaultLogin);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [current, setCurrent] = useState("");
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  // Until the status is known, neither "Set a password" nor "Change password" is shown: a
  // failed read must not make someone who has a password think they have none.
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setLoadError(false);
    apiGet<{ credential: Credential }>("/api/me/password")
      .then((r) => {
        setCredential(r.credential);
        if (r.credential) setLogin(r.credential.login);
      })
      .catch(() => setLoadError(true));
  }, [attempt]);

  const reset = () => {
    setEditing(false);
    setPassword("");
    setConfirm("");
    setCurrent("");
  };

  const save = async () => {
    if (password !== confirm) {
      toast("The two new passwords don’t match", { tone: "error" });
      return;
    }
    setBusy("save");
    try {
      const r = await apiPut<{ credential: Credential }>("/api/me/password", {
        login,
        password,
        ...(credential ? { currentPassword: current } : {}),
      });
      setCredential(r.credential);
      reset();
      toast(credential ? "Password changed" : "Password sign-in turned on");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not save the password", {
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("remove");
    try {
      await api("/api/me/password", { method: "DELETE", json: { currentPassword: current } });
      setCredential(null);
      reset();
      toast("Password sign-in turned off");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not turn off password sign-in", {
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  if (credential === undefined) {
    return loadError ? (
      <PanelError title="Couldn’t load password sign-in" onRetry={() => setAttempt((n) => n + 1)} />
    ) : (
      <SettingsSkeleton rows={1} />
    );
  }

  return (
    <>
      <SettingsRow
        label="Password sign-in"
        description={
          credential ? (
            <>
              Signed in as <span className="text-[var(--text-primary)]">{credential.login}</span>
              {credential.lastLoginAt
                ? `, last used ${relativeTime(credential.lastLoginAt)}`
                : ", not used yet"}
            </>
          ) : (
            "Sign in with a username and password as well as Discord. Useful if Discord is down."
          )
        }
        control={
          editing ? null : (
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              {credential ? "Change password" : "Set a password"}
            </Button>
          )
        }
      />
      {editing ? (
        <form
          className="easel-fade flex max-w-[360px] flex-col gap-2 pb-4"
          aria-label={credential ? "Change password" : "Set a password"}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Input
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            placeholder="Username"
            autoComplete="username"
            aria-label="Username"
            maxLength={32}
            required
          />
          {credential ? (
            <Input
              type="password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              placeholder="Current password"
              autoComplete="current-password"
              aria-label="Current password"
              required
            />
          ) : null}
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="New password, 12 characters or more"
            autoComplete="new-password"
            aria-label="New password"
            minLength={12}
            maxLength={256}
            required
          />
          <Input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Confirm new password"
            autoComplete="new-password"
            aria-label="Confirm new password"
            required
          />
          <div className="mt-1 flex items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              type="submit"
              loading={busy === "save"}
              disabled={busy !== null}
            >
              {credential ? "Change password" : "Set password"}
            </Button>
            <Button size="sm" variant="subtle" type="button" onClick={reset}>
              Cancel
            </Button>
            {credential ? (
              <Button
                size="sm"
                variant="danger"
                type="button"
                className="ml-auto"
                loading={busy === "remove"}
                disabled={busy !== null || !current}
                onClick={() => void remove()}
              >
                Turn off
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
    </>
  );
}
