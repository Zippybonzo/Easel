"use client";

import type { AiClientState } from "@/ai/types";
import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter } from "@/ui/dialog";
import { Check, Copy, Loader2, Plug, Sparkles } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { useWorkspace } from "../providers";
import { CLIENTS, type CheckResult, checkConnection, tokenName } from "./clients";
import "./connect-agent.css";

const openSettingsTab = (tab: string) =>
  window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: tab }));

type Gate = { kind: "loading" } | { kind: "ok" } | { kind: "blocked"; message: string };

function useGate(open: boolean): Gate {
  const { user } = useWorkspace();
  const [state, setState] = useState<AiClientState | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setFailed(false);
    apiGet<AiClientState>("/api/ai/status")
      .then((s) => live && setState(s))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [open]);
  if (user.role === "guest")
    return { kind: "blocked", message: "Guests can't create access keys in this workspace." };
  if (failed) return { kind: "ok" }; // The key request will say what's wrong, if anything is.
  if (!state) return { kind: "loading" };
  if (!state.enabled)
    return {
      kind: "blocked",
      message:
        state.reason === "workspace_off"
          ? "AI is off for this workspace. An admin can turn it on in Settings → AI."
          : "AI isn't available in this workspace right now.",
    };
  if (!state.features.api)
    return {
      kind: "blocked",
      message:
        "The agent API is off here. An admin can turn on Agent API and MCP in Settings → AI.",
    };
  return { kind: "ok" };
}

/** Connect your agent: a guided setup for pointing Claude, Codex, Cursor or Grok at Easel's MCP. */
export function ConnectAgentDialog({
  open,
  onOpenChange,
}: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { workspace } = useWorkspace();
  const { toast } = useToast();
  const gate = useGate(open);
  const [clientId, setClientId] = useState(CLIENTS[0].id);
  const [canWrite, setCanWrite] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const client = CLIENTS.find((c) => c.id === clientId) ?? CLIENTS[0];
  const endpoint = typeof window === "undefined" ? "" : `${window.location.origin}/api/mcp`;
  const shown = token ?? "easel_your-key-appears-here";
  const snippet = useMemo(() => client.snippet(endpoint, shown), [client, endpoint, shown]);

  // Closing forgets the key: it is shown once, and the dialog is where it lives.
  useEffect(() => {
    if (open) return;
    setToken(null);
    setResult(null);
    setCopied(false);
  }, [open]);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const create = async () => {
    setCreating(true);
    try {
      const res = await apiPost<{ token: string }>("/api/tokens", {
        name: tokenName(client),
        scopes: canWrite ? ["read", "write"] : ["read"],
      });
      setToken(res.token);
      setResult(null);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not create the access key", {
        tone: "error",
      });
    } finally {
      setCreating(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippet.code);
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      toast("Could not copy. Select the text and copy it yourself.", { tone: "error" });
    }
  };

  const test = async () => {
    if (!token) return;
    setChecking(true);
    setResult(await checkConnection(endpoint, token));
    setChecking(false);
  };

  const linked = result?.ok === true;
  const step2Done = token !== null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={620} className="easel-ca">
        <div className={cn("ca-hero", linked && "ca-linked")}>
          <div className="ca-stars" aria-hidden />
          <div className="ca-link" aria-hidden>
            <span className="ca-node">
              <Sparkles size={18} style={{ color: "#8b5cf6" }} />
            </span>
            <span className="ca-wire" />
            <span className="ca-node">
              {linked ? <Check size={18} style={{ color: "#38bdf8" }} /> : <Plug size={18} />}
            </span>
          </div>
          <div className="ca-eyebrow">
            <span>Easel Desktop</span>
            <span aria-hidden>·</span>
            <span>MCP</span>
          </div>
          <DialogPrimitive.Title className="ca-title mt-1 text-[22px] font-semibold leading-tight">
            Connect your agent
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-1.5 max-w-[46ch] text-[13px] leading-5 text-[var(--text-secondary)]">
            Let an AI tool read and write {workspace.name} with your permissions, from wherever it
            lives. It takes about a minute.
          </DialogPrimitive.Description>
        </div>

        <DialogBody>
          {gate.kind === "blocked" ? (
            <div
              role="status"
              className="rounded-[10px] border border-[var(--border)] bg-[var(--bg-secondary)] px-3.5 py-3 text-[13px] leading-5 text-[var(--text-secondary)]"
            >
              {gate.message}
            </div>
          ) : (
            <ol className="ca-steps">
              <li className={cn("ca-step", "ca-done")}>
                <span className="ca-num">1</span>
                <div className="min-w-0">
                  <div className="mb-2 text-[14px] font-medium">Pick your agent</div>
                  <div className="ca-picker" role="radiogroup" aria-label="Agent">
                    {CLIENTS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={c.id === clientId}
                        className="ca-chip easel-press"
                        onClick={() => setClientId(c.id)}
                      >
                        <span className="text-[13px] font-medium">{c.name}</span>
                        <span className="text-[11px] text-[var(--text-tertiary)]">{c.tagline}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </li>

              <li className={cn("ca-step", step2Done && "ca-done")}>
                <span className="ca-num">{step2Done ? <Check size={13} /> : 2}</span>
                <div className="min-w-0">
                  <div className="text-[14px] font-medium">Make it an access key</div>
                  <p className="mb-2 mt-0.5 text-[12px] leading-5 text-[var(--text-secondary)]">
                    A personal key, just for {client.name}. It can only do what you can, and only in{" "}
                    {workspace.name}.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      className="inline-flex rounded-[8px] border border-[var(--border)] p-0.5"
                      role="radiogroup"
                      aria-label="What the key can do"
                    >
                      {[
                        { v: true, label: "Read and edit" },
                        { v: false, label: "Read only" },
                      ].map((o) => (
                        <button
                          key={o.label}
                          type="button"
                          role="radio"
                          aria-checked={canWrite === o.v}
                          disabled={step2Done}
                          onClick={() => setCanWrite(o.v)}
                          className={cn(
                            "easel-hover h-6 rounded-[6px] px-2 text-[12px] disabled:opacity-60",
                            canWrite === o.v
                              ? "bg-[var(--bg-active)] font-medium"
                              : "text-[var(--text-secondary)]",
                          )}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                    <Button
                      size="md"
                      variant="primary"
                      onClick={create}
                      loading={creating}
                      disabled={gate.kind === "loading" || step2Done}
                    >
                      {creating ? null : <Sparkles size={14} />}
                      {step2Done ? "Key created" : "Create key"}
                    </Button>
                  </div>
                </div>
              </li>

              <li className={cn("ca-step", copied && "ca-done")}>
                <span className="ca-num">{copied ? <Check size={13} /> : 3}</span>
                <div className="min-w-0">
                  <div className="mb-2 text-[14px] font-medium">Add Easel to {client.name}</div>
                  <div className="ca-code">
                    <div className="ca-code-bar">
                      <span className="truncate">
                        {snippet.label}
                        {snippet.file ? ` · ${snippet.file}` : ""}
                      </span>
                      <Button
                        size="xs"
                        variant="subtle"
                        onClick={copy}
                        disabled={!token}
                        aria-label="Copy"
                      >
                        {copied ? <Check size={13} /> : <Copy size={13} />}
                        {copied ? "Copied" : "Copy"}
                      </Button>
                    </div>
                    <pre
                      className={cn(!token && "ca-secret")}
                      data-shown={token ? "true" : "false"}
                    >
                      <code>{snippet.code}</code>
                    </pre>
                  </div>
                  {token ? (
                    <ul className="ca-rise mt-2.5 list-disc space-y-0.5 pl-4 text-[12px] leading-5 text-[var(--text-secondary)]">
                      {client.after.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
                      Create the key and your own copy appears here, ready to paste.
                    </p>
                  )}
                </div>
              </li>

              <li className={cn("ca-step", linked && "ca-done")}>
                <span className="ca-num">{linked ? <Check size={13} /> : 4}</span>
                <div className="min-w-0">
                  <div className="text-[14px] font-medium">Check the line is open</div>
                  <p className="mb-2 mt-0.5 text-[12px] leading-5 text-[var(--text-secondary)]">
                    Easel calls its own MCP server with your new key, the way your agent will.
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      size="md"
                      variant="outline"
                      onClick={test}
                      disabled={!token || checking}
                    >
                      {checking ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Plug size={14} />
                      )}
                      Test connection
                    </Button>
                    <div aria-live="polite" className="min-w-0 text-[12px]">
                      {checking ? (
                        <span className="ca-pulse text-[var(--text-secondary)]">Listening…</span>
                      ) : result?.ok ? (
                        <span className="ca-rise text-[var(--text-primary)]">
                          Connected. {result.tools} tools ready for your agent.
                        </span>
                      ) : result ? (
                        <span className="ca-rise text-[var(--danger-text)]">{result.message}</span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </li>
            </ol>
          )}
        </DialogBody>

        <DialogFooter>
          <span className="mr-auto text-[12px] text-[var(--text-tertiary)]">
            Keys live in{" "}
            <button
              type="button"
              className="underline underline-offset-2 hover:text-[var(--text-secondary)]"
              onClick={() => {
                onOpenChange(false);
                openSettingsTab("developer");
              }}
            >
              Settings → Developer
            </button>
            , where you can revoke them.
          </span>
          <Button size="md" variant="outline" onClick={() => onOpenChange(false)}>
            {linked ? "Done" : "Close"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
