"use client";

import { useAi } from "@/ai/context";
import { ApiError, apiGet } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Plug, Plus } from "@/ui/icons";
import { Skeleton } from "@/ui/skeleton";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ConnectionDTO } from "../agents/lib";
import { PresetGlyph, StatusDot, statusText } from "./glyph";

export function ConnectionsList() {
  const ai = useAi();
  const { workspace } = useWorkspace();
  const base = workspacePath(workspace.slug, "ai/connections");
  const [list, setList] = useState<ConnectionDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setList((await apiGet<{ connections: ConnectionDTO[] }>("/api/ai/connections")).connections);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn’t load connected tools.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const add = (
    <Button variant="primary" asChild>
      <Link href={`${base}/new`}>
        <Plus size={15} /> Connect a tool
      </Link>
    </Button>
  );
  return (
    <>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div>
          <h1 className="text-[28px] font-bold leading-[1.2] tracking-[-0.01em]">
            Connected tools
          </h1>
          <p className="mt-1 max-w-[60ch] text-[14px] leading-[20px] text-[var(--text-secondary)]">
            Let agents use tools outside Easel, like GitHub or your own code. Each agent only gets
            the tools you give it, and only what its credential allows.
          </p>
        </div>
        {ai.can("connectors") ? add : null}
      </header>
      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-[12px] border border-[var(--border)] px-3 py-3 text-[14px] text-[var(--text-secondary)]"
        >
          {error}
          <Button size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : list === null ? (
        <div className="space-y-2" aria-busy>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[56px]" radius={12} />
          ))}
        </div>
      ) : list.length === 0 ? (
        <EmptyState
          compact
          icon={<Plug size={18} />}
          title="Nothing connected yet"
          description="Connect GitHub, Linear or your own endpoint, and agents can look things up and take action there."
          action={add}
        />
      ) : (
        <ul className="divide-y divide-[var(--border)] rounded-[12px] border border-[var(--border)]">
          {list.map((c) => (
            <li key={c.id}>
              <Link
                href={`${base}/${c.id}`}
                className="easel-hover flex min-h-[60px] items-center gap-3 px-3.5 py-2.5 outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
              >
                <PresetGlyph preset={c.preset} name={c.name} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium leading-[20px]">
                    {c.name}
                  </span>
                  <span className="flex items-center gap-1.5 text-[12px] leading-[17px] text-[var(--text-secondary)]">
                    <StatusDot status={c.enabled ? c.status : "unchecked"} /> {statusText(c)}
                    <span className="text-[var(--text-tertiary)]">
                      · {c.tools.filter((t) => t.enabled).length}{" "}
                      {c.tools.filter((t) => t.enabled).length === 1 ? "tool" : "tools"}
                    </span>
                  </span>
                </span>
                <span className="shrink-0 rounded-[6px] bg-[var(--bg-hover)] px-1.5 py-0.5 text-[12px] text-[var(--text-secondary)]">
                  {c.scope === "personal" ? "Just me" : "Workspace"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
