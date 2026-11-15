"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { EmptyState } from "@/ui/empty-state";
import { ArrowLeft } from "@/ui/icons";
import { Input, Switch } from "@/ui/inputs";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { ConnectionDTO } from "../agents/lib";
import { PresetGlyph, StatusDot, statusText } from "./glyph";

export function ConnectionDetail({ id }: { id: string }) {
  const { workspace } = useWorkspace();
  const router = useRouter();
  const confirm = useConfirm();
  const { toast } = useToast();
  const base = workspacePath(workspace.slug, "ai/connections");
  const [conn, setConn] = useState<ConnectionDTO | null>(null);
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [busy, setBusy] = useState<"test" | "refresh" | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [token, setToken] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiGet<{
        connection: ConnectionDTO;
        agents: { id: string; name: string }[];
      }>(`/api/ai/connections/${id}`);
      setConn(res.connection);
      setAgents(res.agents);
      setError(null);
    } catch (e) {
      setError({
        status: e instanceof ApiError ? e.status : 0,
        message: e instanceof ApiError ? e.message : "Couldn’t load this connection.",
      });
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (kind: "test" | "refresh") => {
    setBusy(kind);
    setNote(null);
    try {
      const res = await apiPost<{ connection: ConnectionDTO; ok: boolean; message: string | null }>(
        `/api/ai/connections/${id}/${kind === "test" ? "test" : "refresh"}`,
      );
      setConn(res.connection);
      setNote({
        ok: res.ok,
        text: res.ok
          ? kind === "test"
            ? "The connection works."
            : "Tools are up to date."
          : (res.message ?? "Couldn’t connect."),
      });
    } catch (e) {
      setNote({
        ok: false,
        text: e instanceof ApiError ? e.message : "Couldn’t reach the server. Try again.",
      });
    } finally {
      setBusy(null);
    }
  };
  const patch = async (
    p: Record<string, unknown>,
    optimistic?: (c: ConnectionDTO) => ConnectionDTO,
  ) => {
    const before = conn;
    if (optimistic && conn) setConn(optimistic(conn));
    try {
      const res = await apiPatch<{ connection: ConnectionDTO }>(`/api/ai/connections/${id}`, p);
      setConn(res.connection);
    } catch (e) {
      setConn(before);
      toast(e instanceof ApiError ? e.message : "Couldn’t save that.", { tone: "error" });
    }
  };

  if (error)
    return (
      <EmptyState
        title={error.status === 404 ? "This connection isn’t here" : "Couldn’t open it"}
        description={error.message}
        action={
          <Button asChild>
            <Link href={base}>Back to connected tools</Link>
          </Button>
        }
      />
    );
  if (!conn)
    return (
      <div className="space-y-3" aria-busy>
        <Skeleton className="h-12 w-1/2" radius={10} />
        <Skeleton className="h-[220px]" radius={12} />
      </div>
    );

  const disabled = new Set(conn.tools.filter((t) => !t.enabled).map((t) => t.name));
  return (
    <div>
      <Link
        href={base}
        className="mb-4 inline-flex items-center gap-1 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <ArrowLeft size={14} /> Connected tools
      </Link>
      <header className="mb-5 flex flex-wrap items-center gap-3">
        <PresetGlyph preset={conn.preset} name={conn.name} size={40} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[24px] font-bold leading-[1.2] tracking-[-0.01em]">
            {conn.name}
          </h1>
          <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-[var(--text-secondary)]">
            <StatusDot status={conn.enabled ? conn.status : "unchecked"} /> {statusText(conn)}
            {conn.lastCheckedAt ? (
              <span className="text-[var(--text-tertiary)]">
                · checked {relativeTime(conn.lastCheckedAt)}
              </span>
            ) : null}
            <span className="text-[var(--text-tertiary)]">
              · {conn.scope === "personal" ? "Just you" : "Whole workspace"}
            </span>
          </p>
        </div>
        {conn.canEdit ? (
          <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            {conn.enabled ? "On" : "Off"}
            <Switch
              checked={conn.enabled}
              onCheckedChange={(v) => patch({ enabled: v }, (c) => ({ ...c, enabled: v }))}
              aria-label="Connection is on"
            />
          </label>
        ) : null}
      </header>

      {conn.status === "error" && conn.statusDetail ? (
        <p
          role="alert"
          className="mb-4 rounded-[10px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] leading-[19px] text-[var(--danger-text)]"
        >
          {conn.statusDetail} Agents that use this tool will see it fail until it is fixed.
        </p>
      ) : null}

      {conn.canEdit ? (
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <Button variant="outline" loading={busy === "test"} onClick={() => run("test")}>
            Test connection
          </Button>
          <Button variant="outline" loading={busy === "refresh"} onClick={() => run("refresh")}>
            Refresh tools
          </Button>
          <span
            aria-live="polite"
            className={cn(
              "text-[13px]",
              note && !note.ok ? "text-[var(--danger-text)]" : "text-[var(--text-secondary)]",
            )}
          >
            {note?.text}
          </span>
        </div>
      ) : null}

      <section className="mb-8">
        <h2 className="mb-1 text-[15px] font-semibold">Tools</h2>
        <p className="mb-2 text-[13px] text-[var(--text-secondary)]">
          {conn.kind === "http"
            ? "Your endpoint is exposed as one tool."
            : "Switch off any an agent should not use."}{" "}
          Tools marked read only can run for people who can’t edit pages.
        </p>
        {conn.tools.length === 0 ? (
          <p className="text-[13px] text-[var(--text-tertiary)]">
            No tools yet. Refresh to look again.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)] rounded-[10px] border border-[var(--border)]">
            {conn.tools.map((t) => (
              <li key={t.name} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[14px] font-medium leading-[20px]">
                    <span id={`tool-${t.name}`} className="truncate">
                      {t.name}
                    </span>
                    {t.readOnly ? (
                      <span className="rounded-[4px] bg-[var(--bg-hover)] px-1 text-[11px] font-normal text-[var(--text-secondary)]">
                        read only
                      </span>
                    ) : null}
                  </div>
                  {t.description ? (
                    <div className="line-clamp-2 text-[12px] leading-[17px] text-[var(--text-secondary)]">
                      {t.description}
                    </div>
                  ) : null}
                </div>
                {conn.canEdit ? (
                  <Switch
                    checked={t.enabled}
                    aria-labelledby={`tool-${t.name}`}
                    onCheckedChange={(on) => {
                      const next = new Set(disabled);
                      on ? next.delete(t.name) : next.add(t.name);
                      void patch({ disabledTools: [...next] }, (c) => ({
                        ...c,
                        tools: c.tools.map((x) => (x.name === t.name ? { ...x, enabled: on } : x)),
                      }));
                    }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {conn.canEdit ? (
        <section className="mb-8">
          <h2 className="mb-1 text-[15px] font-semibold">Credential</h2>
          {replacing ? (
            <div className="flex max-w-[460px] items-center gap-2">
              <Input
                type="password"
                autoComplete="off"
                autoFocus
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste the new one"
                aria-label="New credential"
              />
              <Button
                variant="primary"
                disabled={!token}
                onClick={async () => {
                  await patch({ token });
                  setReplacing(false);
                  setToken("");
                  void run("test");
                }}
              >
                Save
              </Button>
              <Button
                variant="subtle"
                onClick={() => {
                  setReplacing(false);
                  setToken("");
                }}
              >
                Cancel
              </Button>
            </div>
          ) : (
            <p className="flex items-center gap-3 text-[14px]">
              <span className="font-mono text-[13px] text-[var(--text-secondary)]">
                {conn.secretHint ?? "None saved"}
              </span>
              <Button size="sm" variant="outline" onClick={() => setReplacing(true)}>
                {conn.secretHint ? "Replace" : "Add"}
              </Button>
            </p>
          )}
          {conn.url ? (
            <p className="mt-2 break-all text-[12px] text-[var(--text-tertiary)]">{conn.url}</p>
          ) : null}
        </section>
      ) : null}

      <section className="mb-8">
        <h2 className="mb-1 text-[15px] font-semibold">Used by</h2>
        {agents.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {agents.map((a) => (
              <li key={a.id}>
                <Link
                  className="easel-hover inline-flex h-7 items-center rounded-[8px] bg-[var(--bg-hover)] px-2 text-[13px] hover:bg-[var(--bg-active)]"
                  href={`${workspacePath(workspace.slug, "ai/agents")}/${a.id}`}
                >
                  {a.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-[var(--text-tertiary)]">
            No agent uses it yet. Add it in an agent’s settings.
          </p>
        )}
      </section>

      {conn.canEdit ? (
        <Button
          variant="danger"
          onClick={async () => {
            if (
              !(await confirm({
                title: `Remove “${conn.name}”?`,
                description:
                  "Agents lose these tools straight away. The saved credential is deleted.",
                confirmLabel: "Remove",
              }))
            )
              return;
            await apiDelete(`/api/ai/connections/${id}`).catch(() => null);
            router.push(base);
          }}
        >
          Remove connection
        </Button>
      ) : null}
    </div>
  );
}
