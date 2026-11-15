"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import {
  HubBadge,
  HubEmpty,
  HubHeader,
  HubList,
  HubRow,
  HubSection,
  PropertyList,
  PropertyRow,
} from "@/ui/ai/hub/kit";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Check, Globe, Link as LinkIcon, Lock, Users, X } from "@/ui/icons";
import { Input, Switch } from "@/ui/inputs";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { ConnectionDTO } from "../agents/lib";
import { PresetGlyph, StatusBadge } from "./glyph";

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
      <div className="pt-14">
        <HubEmpty
          title={error.status === 404 ? "This connection isn’t here" : "Couldn’t open it"}
          description={error.message}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={base}>Back to connected tools</Link>
            </Button>
          }
        />
      </div>
    );
  if (!conn)
    return (
      <div className="space-y-3 pt-14" aria-busy>
        <Skeleton className="h-12 w-12" radius={10} />
        <Skeleton className="h-9 w-1/2" radius={8} />
        <Skeleton className="h-[160px]" radius={10} />
      </div>
    );

  const disabled = new Set(conn.tools.filter((t) => !t.enabled).map((t) => t.name));
  return (
    <>
      <HubHeader
        icon={<PresetGlyph preset={conn.preset} name={conn.name} size={48} />}
        title={conn.name}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusBadge c={conn} />
            {conn.lastCheckedAt ? (
              <span className="text-[13px] text-[var(--text-tertiary)]">
                Checked {relativeTime(conn.lastCheckedAt)}
              </span>
            ) : null}
          </span>
        }
        actions={
          conn.canEdit ? (
            <label className="flex min-h-8 items-center gap-2 text-[14px] text-[var(--text-secondary)]">
              {conn.enabled ? "On" : "Off"}
              <Switch
                checked={conn.enabled}
                onCheckedChange={(v) => patch({ enabled: v }, (c) => ({ ...c, enabled: v }))}
                aria-label="Connection is on"
              />
            </label>
          ) : null
        }
      />

      {conn.status === "error" && conn.statusDetail ? (
        <p role="alert" className="mb-4 px-2 text-[14px] leading-[1.5] text-[var(--danger-text)]">
          {conn.statusDetail} Agents that use this tool will see it fail until it is fixed.
        </p>
      ) : null}

      <PropertyList className="ai-rise">
        {conn.url ? (
          <PropertyRow icon={<Globe size={14} />} label="Address">
            <span className="break-all px-1.5 py-1 font-mono text-[13px] text-[var(--text-secondary)]">
              {conn.url}
            </span>
          </PropertyRow>
        ) : null}
        {conn.canEdit ? (
          <PropertyRow
            icon={<Lock size={14} />}
            label="Credential"
            hint="Saved encrypted and never shown. Replace it to change it."
          >
            {replacing ? (
              <div className="flex w-full max-w-[460px] flex-wrap items-center gap-2 sm:flex-nowrap">
                <Input
                  type="password"
                  autoComplete="off"
                  autoFocus
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Paste the new one"
                  aria-label="New credential"
                  className="min-w-0 flex-1"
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
              <span className="flex items-center gap-2 px-1.5">
                <span className="font-mono text-[13px] text-[var(--text-secondary)]">
                  {conn.secretHint ?? "None saved"}
                </span>
                <Button size="sm" variant="subtle" onClick={() => setReplacing(true)}>
                  {conn.secretHint ? "Replace" : "Add"}
                </Button>
              </span>
            )}
          </PropertyRow>
        ) : null}
        <PropertyRow
          icon={conn.scope === "personal" ? <Lock size={14} /> : <Users size={14} />}
          label="Available to"
        >
          <span className="px-1.5 text-[14px]">
            {conn.scope === "personal" ? "Just you" : "Everyone in the workspace"}
          </span>
        </PropertyRow>
        <PropertyRow
          icon={<LinkIcon size={14} />}
          label="Used by"
          hint={agents.length ? undefined : "No agent uses it yet. Add it in an agent’s settings."}
        >
          {agents.length ? (
            <ul className="flex flex-wrap gap-1.5 px-0.5 py-0.5">
              {agents.map((a) => (
                <li key={a.id}>
                  <Link
                    className="easel-hover inline-flex h-8 items-center rounded-[8px] bg-[var(--bg-hover)] px-2.5 text-[13px] outline-none hover:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]"
                    href={`${workspacePath(workspace.slug, "ai/agents")}/${a.id}`}
                  >
                    {a.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <span className="px-1.5 text-[14px] text-[var(--text-tertiary)]">None</span>
          )}
        </PropertyRow>
      </PropertyList>

      {conn.canEdit ? (
        <div className="mt-5 flex flex-wrap items-center gap-2 px-1">
          <Button variant="outline" loading={busy === "test"} onClick={() => run("test")}>
            Test connection
          </Button>
          <Button variant="outline" loading={busy === "refresh"} onClick={() => run("refresh")}>
            Refresh tools
          </Button>
          <span
            aria-live="polite"
            className={cn(
              "flex items-center gap-1.5 text-[14px]",
              note?.ok ? "text-[var(--color-text-green)]" : "text-[var(--danger-text)]",
            )}
          >
            {note ? (
              <>
                {note.ok ? <Check size={14} /> : <X size={14} />}
                {note.text}
              </>
            ) : null}
          </span>
        </div>
      ) : null}

      <HubSection
        className="mt-10"
        title={`Tools${conn.tools.length ? ` · ${conn.tools.length}` : ""}`}
        description={`${
          conn.kind === "http"
            ? "Your endpoint is exposed as one tool."
            : "Switch off any an agent should not use."
        } Tools marked read only can run for people who can’t edit pages.`}
      >
        {conn.tools.length === 0 ? (
          <p className="px-2 text-[14px] text-[var(--text-tertiary)]">
            No tools yet. Refresh to look again.
          </p>
        ) : (
          <HubList>
            {conn.tools.map((t) => (
              <HubRow
                key={t.name}
                title={<span id={`tool-${t.name}`}>{t.name}</span>}
                description={t.description || undefined}
                meta={
                  <span className="flex items-center gap-3">
                    {t.readOnly ? <HubBadge>Read only</HubBadge> : null}
                    {conn.canEdit ? (
                      <Switch
                        checked={t.enabled}
                        aria-labelledby={`tool-${t.name}`}
                        onCheckedChange={(on) => {
                          const next = new Set(disabled);
                          on ? next.delete(t.name) : next.add(t.name);
                          void patch({ disabledTools: [...next] }, (c) => ({
                            ...c,
                            tools: c.tools.map((x) =>
                              x.name === t.name ? { ...x, enabled: on } : x,
                            ),
                          }));
                        }}
                      />
                    ) : null}
                  </span>
                }
              />
            ))}
          </HubList>
        )}
      </HubSection>

      {conn.canEdit ? (
        <div className="mt-10">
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
        </div>
      ) : null}
    </>
  );
}
