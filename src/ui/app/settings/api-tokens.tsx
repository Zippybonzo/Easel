"use client";

import { apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { Copy, Plus, Trash2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { useWorkspace } from "../providers";

export function ApiTokens() {
  const { toast } = useToast();
  const { workspace } = useWorkspace();
  const [tokens, setTokens] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);

  const load = () => apiGet<{ tokens: any[] }>("/api/tokens").then((r) => setTokens(r.tokens));
  useEffect(() => {
    load().catch(() => {});
  }, []);

  const revoke = async (token: { id: string }) => {
    await apiDelete(`/api/tokens/${token.id}`);
    load();
  };

  return (
    <div>
      <p className="mb-3 text-[13px] text-[var(--text-secondary)]">
        Personal tokens let scripts call the Easel API as you, and only inside{" "}
        <span className="font-medium text-[var(--text-primary)]">{workspace.name}</span>. Each
        workspace has its own tokens. Treat them like passwords.
      </p>
      <form
        className="mb-3 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const res = await apiPost<{ token: string }>("/api/tokens", {
            name: name.trim(),
            scopes: ["read", "write"],
          });
          setCreated(res.token);
          setName("");
          load();
        }}
      >
        <Input placeholder="Token name" value={name} onChange={(e) => setName(e.target.value)} />
        <Button size="sm" variant="primary" type="submit">
          <Plus size={14} /> Create
        </Button>
      </form>

      {created ? (
        <div className="mb-3 flex items-center gap-2 rounded-[4px] bg-[var(--color-bg-green)] px-3 py-2">
          <code className="min-w-0 flex-1 truncate font-mono text-[12px]">{created}</code>
          <Button
            size="xs"
            variant="subtle"
            onClick={() => {
              navigator.clipboard.writeText(created);
              toast("Token copied — it will not be shown again");
            }}
          >
            <Copy size={13} /> Copy
          </Button>
        </div>
      ) : null}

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
          <div className="flex items-center gap-2 border-b border-[var(--border)] py-2">
            <span className="min-w-0 flex-1 truncate text-[14px]">{t.name}</span>
            <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
              {t.last_used_at ? `used ${relativeTime(t.last_used_at)}` : "never used"}
            </span>
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Revoke token"
              onClick={() => void revoke(t)}
            >
              <Trash2 size={14} className="text-[var(--danger)]" />
            </Button>
          </div>
        </EntriesContextMenu>
      ))}
    </div>
  );
}
