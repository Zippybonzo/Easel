"use client";

import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button, iconButtonClass } from "@/ui/button";
import { Copy, Plus, Trash2 } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { useWorkspace } from "../providers";
import { SettingsEmpty, SettingsSection, SettingsSkeleton, SettingsTable } from "./primitives";

type Token = {
  id: string;
  name: string;
  scopes: string[] | string;
  last_used_at: string | null;
  created_at: string;
};

const scopesOf = (t: Token) =>
  (Array.isArray(t.scopes) ? t.scopes : String(t.scopes ?? "").split(/[,\s]+/)).filter(Boolean);

export function ApiTokens() {
  const { toast } = useToast();
  const { workspace, user } = useWorkspace();
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState("write");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  const load = () =>
    apiGet<{ tokens: Token[] }>("/api/tokens")
      .then((r) => setTokens(r.tokens))
      .catch(() => setTokens([]));
  useEffect(() => {
    void load();
  }, []);

  const revoke = async (token: Token) => {
    if (!confirm(`Revoke "${token.name}"? Anything using it stops working right away.`)) return;
    try {
      await apiDelete(`/api/tokens/${token.id}`);
      void load();
    } catch {
      toast("Could not revoke the token", { tone: "error" });
    }
  };

  return (
    <SettingsSection
      title="Personal API tokens"
      description={`Tokens call the API as you, and only inside ${workspace.name}. Treat them like passwords.`}
    >
      {user.role !== "guest" ? (
        <form
          className="flex flex-wrap items-center gap-2 py-3"
          data-settings-row
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            setCreating(true);
            try {
              const res = await apiPost<{ token: string }>("/api/tokens", {
                name: name.trim(),
                scopes: scope === "write" ? ["read", "write"] : ["read"],
              });
              setCreated(res.token);
              setName("");
              void load();
            } catch (err) {
              toast(err instanceof ApiError ? err.message : "Could not create the token", {
                tone: "error",
              });
            } finally {
              setCreating(false);
            }
          }}
        >
          <Input
            className="min-w-[180px] flex-1"
            placeholder="Token name, like Backup script"
            aria-label="Token name"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Select
            value={scope}
            onValueChange={setScope}
            options={[
              { value: "write", label: "Read and write" },
              { value: "read", label: "Read only" },
            ]}
          />
          <Button
            size="sm"
            variant="primary"
            type="submit"
            loading={creating}
            disabled={!name.trim()}
          >
            {creating ? null : <Plus size={14} />} Create token
          </Button>
        </form>
      ) : null}

      {created ? (
        <div className="easel-fade mb-2 rounded-[10px] bg-[var(--color-bg-green)] px-3 py-2.5">
          <div className="mb-1.5 text-[12px] text-[var(--text-secondary)]">
            Copy your new token now. It will not be shown again.
          </div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate font-mono text-[12px]">{created}</code>
            <Button
              size="sm"
              variant="subtle"
              onClick={() => {
                void navigator.clipboard.writeText(created).catch(() => {});
                toast("Token copied");
              }}
            >
              <Copy size={14} /> Copy
            </Button>
            <Button size="sm" variant="subtle" onClick={() => setCreated(null)}>
              Done
            </Button>
          </div>
        </div>
      ) : null}

      {tokens === null ? (
        <SettingsSkeleton />
      ) : tokens.length ? (
        <SettingsTable>
          <div data-head className="gap-3">
            <span className="min-w-0 flex-1">Name</span>
            <span className="hidden w-[110px] sm:block">Access</span>
            <span className="w-[110px]">Last used</span>
            <span className="w-7" />
          </div>
          {tokens.map((t) => (
            <EntriesContextMenu
              key={t.id}
              entries={[
                {
                  type: "item",
                  label: "Revoke token",
                  icon: <Trash2 size={15} />,
                  danger: true,
                  onSelect: () => void revoke(t),
                },
              ]}
            >
              <div data-tr className="gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{t.name}</span>
                  <span className="block text-[12px] text-[var(--text-secondary)]">
                    Created {relativeTime(t.created_at)}
                  </span>
                </span>
                <span className="hidden w-[110px] text-[13px] text-[var(--text-secondary)] sm:block">
                  {scopesOf(t).includes("write") ? "Read and write" : "Read only"}
                </span>
                <span className="w-[110px] text-[13px] text-[var(--text-secondary)]">
                  {t.last_used_at ? relativeTime(t.last_used_at) : "Never"}
                </span>
                <button
                  type="button"
                  className={iconButtonClass}
                  aria-label={`Revoke ${t.name}`}
                  onClick={() => void revoke(t)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </EntriesContextMenu>
          ))}
        </SettingsTable>
      ) : (
        <SettingsEmpty>You have no API tokens.</SettingsEmpty>
      )}
    </SettingsSection>
  );
}
