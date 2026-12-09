"use client";

import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Code2, Plus, Trash2 } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { PanelError } from "@/ui/panel-error";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useState } from "react";
import { useWorkspace } from "../providers";
import {
  SettingsEmpty,
  SettingsSecret,
  SettingsSection,
  SettingsSkeleton,
  SettingsTable,
  rowDangerActionClass,
} from "./primitives";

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
  const confirm = useConfirm();
  const { workspace, user } = useWorkspace();
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState("write");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  // A failed first load says so, with a retry; a failed refresh keeps the list already shown.
  const load = () => {
    setLoadError(false);
    return apiGet<{ tokens: Token[] }>("/api/tokens")
      .then((r) => setTokens(r.tokens))
      .catch(() => setLoadError(true));
  };
  useEffect(() => {
    void load();
  }, []);

  const revoke = async (token: Token) => {
    const ok = await confirm({
      title: `Revoke the token “${token.name}”?`,
      description: "Anything using it stops working right away.",
      confirmLabel: "Revoke token",
      destructive: true,
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/tokens/${token.id}`);
      setTokens((prev) => (prev ?? []).filter((t) => t.id !== token.id));
      toast("Token revoked");
      void load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not revoke the token", { tone: "error" });
    }
  };

  return (
    <SettingsSection
      title="Personal API tokens"
      description={`Tokens call the API as you, and only inside ${workspace.name}. Treat them like passwords.`}
    >
      {user.role !== "guest" ? (
        <form
          className="flex flex-wrap items-center gap-2 py-2.5"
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
        <SettingsSecret
          title="Your new token"
          hint="Copy it now. Easel will not show it again."
          value={created}
          onDone={() => setCreated(null)}
        />
      ) : null}

      {tokens === null && loadError ? (
        <PanelError title="Couldn’t load API tokens" onRetry={() => void load()} />
      ) : tokens === null ? (
        <SettingsSkeleton rows={2} table />
      ) : tokens.length ? (
        <SettingsTable>
          <div data-head className="gap-3">
            <span className="min-w-0 flex-1">Name</span>
            <span className="hidden w-[120px] sm:block">Access</span>
            <span className="w-[120px]">Last used</span>
            <span className="w-7 shrink-0" />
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
              <div data-tr className="group gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{t.name}</span>
                  <span className="block truncate text-[12px] tabular-nums text-[var(--text-secondary)]">
                    Created {relativeTime(t.created_at)}
                  </span>
                </span>
                <span className="hidden w-[120px] truncate text-[13px] text-[var(--text-secondary)] sm:block">
                  {scopesOf(t).includes("write") ? "Read and write" : "Read only"}
                </span>
                <span className="w-[120px] truncate text-[13px] tabular-nums text-[var(--text-secondary)]">
                  {t.last_used_at ? relativeTime(t.last_used_at) : "Never"}
                </span>
                <Tooltip label="Revoke token">
                  <button
                    type="button"
                    className={rowDangerActionClass}
                    aria-label={`Revoke ${t.name}`}
                    onClick={() => void revoke(t)}
                  >
                    <Trash2 size={15} />
                  </button>
                </Tooltip>
              </div>
            </EntriesContextMenu>
          ))}
        </SettingsTable>
      ) : (
        <SettingsEmpty
          icon={<Code2 size={16} />}
          description={
            user.role === "guest"
              ? undefined
              : "Name one above to create it. You can revoke a token at any time."
          }
        >
          No API tokens yet
        </SettingsEmpty>
      )}
    </SettingsSection>
  );
}
