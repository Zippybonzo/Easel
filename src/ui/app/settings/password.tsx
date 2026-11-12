"use client";

import { api, apiGet, apiPut } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { Input } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { SettingsRow } from "./primitives";

type Credential = { login: string; lastLoginAt: string | null } | null;

export function PasswordSettings({ defaultLogin }: { defaultLogin: string }) {
  const { toast } = useToast();
  const [credential, setCredential] = useState<Credential | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [login, setLogin] = useState(defaultLogin);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [current, setCurrent] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiGet<{ credential: Credential }>("/api/me/password")
      .then((r) => {
        setCredential(r.credential);
        if (r.credential) setLogin(r.credential.login);
      })
      .catch(() => setCredential(null));
  }, []);

  const reset = () => {
    setEditing(false);
    setPassword("");
    setConfirm("");
    setCurrent("");
  };

  const save = async () => {
    if (password !== confirm) {
      toast("The passwords don't match");
      return;
    }
    setBusy(true);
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
      toast(error instanceof Error ? error.message : "Couldn't save the password");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api("/api/me/password", { method: "DELETE", json: { currentPassword: current } });
      setCredential(null);
      reset();
      toast("Password sign-in turned off");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't turn off password sign-in");
    } finally {
      setBusy(false);
    }
  };

  if (credential === undefined)
    return <SettingsRow label="Password sign-in" description="Loading…" />;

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
            placeholder="New password (12+ characters)"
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
            <Button size="sm" variant="primary" type="submit" loading={busy}>
              Save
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
                disabled={busy || !current}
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
