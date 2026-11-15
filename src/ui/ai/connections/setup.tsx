"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { ApiError, apiPatch, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import {
  CONNECTION_PRESETS,
  type ConnectionPreset,
  presetById,
} from "@/server/ai/connections/presets";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { ArrowLeft, Check, ExternalLink } from "@/ui/icons";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { PresetGlyph } from "./glyph";

type TestedTool = { name: string; description: string; readOnly: boolean };

const SUPPORT: Record<ConnectionPreset["support"], { label: string; tone: string }> = {
  token: { label: "Paste a token", tone: "text-[var(--color-text-green)]" },
  maybe: { label: "Needs admin to allow tokens", tone: "text-[var(--color-text-orange)]" },
  own_url: { label: "Bring your own address", tone: "text-[var(--text-secondary)]" },
};

const SCHEMA_EXAMPLE =
  '{\n  "type": "object",\n  "properties": {\n    "order_id": { "type": "string", "description": "The order to look up" }\n  },\n  "required": ["order_id"]\n}';

/** Preset grid, then the guided steps, a token field, a test, the tool list, and Save. */
export function ConnectionSetup() {
  const ai = useAi();
  const router = useRouter();
  const params = useSearchParams();
  const { workspace } = useWorkspace();
  const base = workspacePath(workspace.slug, "ai/connections");
  const [preset, setPreset] = useState<ConnectionPreset | null>(presetById(params.get("preset")));
  const [name, setName] = useState(preset?.name ?? "");
  const [url, setUrl] = useState(preset?.url ?? "");
  const [token, setToken] = useState("");
  const [scope, setScope] = useState<"workspace" | "personal">(
    ai.canBuild ? "workspace" : "personal",
  );
  const [header, setHeader] = useState("");
  const [toolName, setToolName] = useState("");
  const [toolDesc, setToolDesc] = useState("");
  const [method, setMethod] = useState<"GET" | "POST">("POST");
  const [schema, setSchema] = useState(SCHEMA_EXAMPLE);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tested, setTested] = useState<TestedTool[] | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);

  const pick = (p: ConnectionPreset) => {
    setPreset(p);
    setName(p.name);
    setUrl(p.url ?? "");
    setTested(null);
    setMessage(null);
  };

  const body = () => {
    let tool: unknown;
    if (preset?.kind === "http") {
      let inputSchema: unknown;
      try {
        inputSchema = JSON.parse(schema);
      } catch {
        throw new Error("The input schema isn’t valid JSON.");
      }
      tool = { name: toolName.trim(), description: toolDesc.trim(), method, inputSchema };
    }
    return {
      kind: preset?.kind ?? "mcp",
      preset: preset?.id ?? null,
      name: name.trim(),
      url: url.trim(),
      token: token || undefined,
      ...(header.trim() ? { authHeader: header.trim(), authScheme: "raw" as const } : {}),
      ...(tool ? { tool } : {}),
    };
  };

  const test = async () => {
    setTesting(true);
    setMessage(null);
    try {
      const res = await apiPost<{ ok: boolean; message?: string; tools?: TestedTool[] }>(
        "/api/ai/connections/test",
        body(),
      );
      if (res.ok) {
        setTested(res.tools ?? []);
        setOff(new Set());
      } else {
        setTested(null);
        setMessage(res.message ?? "Couldn’t connect.");
      }
    } catch (e) {
      setTested(null);
      setMessage(
        e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Couldn’t connect.",
      );
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await apiPost<{ connection: { id: string } }>("/api/ai/connections", {
        ...body(),
        scope,
      });
      if (off.size)
        await apiPatch(`/api/ai/connections/${res.connection.id}`, {
          disabledTools: [...off],
        }).catch(() => {});
      router.push(`${base}/${res.connection.id}`);
    } catch (e) {
      setMessage(e instanceof ApiError ? e.message : "Couldn’t save. Try again.");
      setSaving(false);
    }
  };

  if (!preset)
    return (
      <>
        <Link
          href={base}
          className="mb-4 inline-flex items-center gap-1 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft size={14} /> Connected tools
        </Link>
        <h1 className="text-[28px] font-bold leading-[1.2] tracking-[-0.01em]">Connect a tool</h1>
        <p className="mb-5 mt-1 text-[14px] leading-[20px] text-[var(--text-secondary)]">
          Choose what to connect. Setup takes about two minutes.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {CONNECTION_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => pick(p)}
              className="easel-hover flex items-start gap-3 rounded-[12px] border border-[var(--border)] p-3 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
            >
              <PresetGlyph preset={p.id} name={p.name} />
              <span className="min-w-0">
                <span className="block text-[14px] font-medium leading-[20px]">{p.name}</span>
                <span className="block text-[13px] leading-[18px] text-[var(--text-secondary)]">
                  {p.blurb}
                </span>
                <span className={cn("mt-1 block text-[12px]", SUPPORT[p.support].tone)}>
                  {SUPPORT[p.support].label}
                </span>
              </span>
            </button>
          ))}
        </div>
      </>
    );

  const http = preset.kind === "http";
  const canTest =
    !!name.trim() && !!url.trim() && (!http || (!!toolName.trim() && !!toolDesc.trim()));
  return (
    <div className="max-w-[640px]">
      <button
        type="button"
        onClick={() => {
          setPreset(null);
          setTested(null);
        }}
        className="mb-4 inline-flex items-center gap-1 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <ArrowLeft size={14} /> All tools
      </button>
      <div className="mb-5 flex items-center gap-3">
        <PresetGlyph preset={preset.id} name={preset.name} size={40} />
        <div>
          <h1 className="text-[24px] font-bold leading-[1.2] tracking-[-0.01em]">
            Connect {preset.name}
          </h1>
          <p className="text-[14px] text-[var(--text-secondary)]">{preset.blurb}</p>
        </div>
      </div>

      <div
        className={cn(
          "mb-5 rounded-[12px] px-3.5 py-3 text-[13px] leading-[19px]",
          preset.support === "token"
            ? "bg-[var(--bg-hover)]"
            : "border border-[var(--border-strong)]",
        )}
      >
        <p className="font-medium">{preset.auth}</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[var(--text-secondary)]">
          {preset.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <a
          href={preset.docsUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
        >
          {preset.name} docs <ExternalLink size={12} />
        </a>
      </div>

      <div className="space-y-4">
        <label className="block text-[13px] font-medium">
          Name
          <Input
            className="mt-1"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="block text-[13px] font-medium">
          {http ? "Endpoint address (https)" : "Server address"}
          <Input
            className="mt-1"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setTested(null);
            }}
            placeholder={http ? "https://my-worker.example.workers.dev/lookup" : "https://…/mcp"}
            inputMode="url"
            autoComplete="off"
          />
        </label>
        {http ? (
          <>
            <p className="rounded-[10px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] leading-[19px] text-[var(--text-secondary)]">
              This is your own code as a tool. Easel calls an https endpoint you run, for example on
              your own Cloudflare Worker, with the arguments below as JSON. The code runs on your
              infrastructure, not on Easel. Testing sends one empty request with an{" "}
              <code>x-easel-test</code> header.
            </p>
            <label className="block text-[13px] font-medium">
              Tool name
              <Input
                className="mt-1"
                value={toolName}
                onChange={(e) => setToolName(e.target.value.replace(/[^A-Za-z0-9_-]/g, "_"))}
                placeholder="lookup_order"
                maxLength={64}
              />
            </label>
            <label className="block text-[13px] font-medium">
              What it does
              <Textarea
                className="mt-1 min-h-[64px]"
                value={toolDesc}
                onChange={(e) => setToolDesc(e.target.value)}
                placeholder="Looks up an order’s status by its id."
                maxLength={1000}
              />
            </label>
            <label className="block text-[13px] font-medium">
              Method
              <Select
                className="mt-1 w-[140px]"
                value={method}
                onValueChange={(v) => setMethod(v as "GET" | "POST")}
                options={[
                  { value: "POST", label: "POST (JSON body)" },
                  { value: "GET", label: "GET (query string)" },
                ]}
              />
            </label>
            <label className="block text-[13px] font-medium">
              Arguments (JSON schema)
              <Textarea
                className="mt-1 min-h-[150px] font-mono text-[12px] leading-[18px]"
                value={schema}
                onChange={(e) => setSchema(e.target.value)}
                spellCheck={false}
              />
            </label>
          </>
        ) : null}
        <label className="block text-[13px] font-medium">
          {preset.tokenLabel}
          <Input
            className="mt-1"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              setTested(null);
            }}
            placeholder="Paste it here"
          />
          <span className="mt-1 block text-[12px] font-normal text-[var(--text-secondary)]">
            It goes straight to the server and is stored encrypted. It is never shown again, and
            never typed into a chat.
          </span>
        </label>
        {preset.id === "custom_mcp" || http ? (
          <label className="block text-[13px] font-medium">
            Header name (optional)
            <Input
              className="mt-1"
              value={header}
              onChange={(e) => setHeader(e.target.value)}
              placeholder="Authorization (default). Or X-Api-Key"
            />
          </label>
        ) : null}
        <label className="block text-[13px] font-medium">
          Who can use it
          <Select
            className="mt-1 w-[220px]"
            value={scope}
            onValueChange={(v) => setScope(v as "workspace" | "personal")}
            options={[
              ...(ai.canBuild ? [{ value: "workspace", label: "Everyone in the workspace" }] : []),
              { value: "personal", label: "Just me" },
            ]}
          />
        </label>
      </div>

      <div className="mt-5 flex items-center gap-2">
        <Button
          variant={tested ? "outline" : "primary"}
          onClick={test}
          loading={testing}
          disabled={!canTest}
        >
          {tested ? "Test again" : "Test connection"}
        </Button>
        <span aria-live="polite" className="text-[13px] text-[var(--text-secondary)]">
          {testing ? "Connecting…" : ""}
        </span>
      </div>
      {message ? (
        <p role="alert" className="mt-3 text-[13px] leading-[19px] text-[var(--danger-text)]">
          {message}
        </p>
      ) : null}

      {tested ? (
        <section className="mt-6" aria-label="Tools">
          <h2 className="mb-1 flex items-center gap-1.5 text-[15px] font-semibold">
            <Check size={15} className="text-[var(--color-text-green)]" /> Connected.{" "}
            {tested.length} {tested.length === 1 ? "tool" : "tools"} found.
          </h2>
          <p className="mb-2 text-[13px] text-[var(--text-secondary)]">
            Switch off any an agent should never use. Tools that only read can run for people who
            can’t edit.
          </p>
          <ul className="divide-y divide-[var(--border)] rounded-[10px] border border-[var(--border)]">
            {tested.map((t) => (
              <li key={t.name} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[14px] font-medium leading-[20px]">
                    <span id={`t-${t.name}`} className="truncate">
                      {t.name}
                    </span>
                    {t.readOnly ? (
                      <span className="rounded-[4px] bg-[var(--bg-hover)] px-1 text-[11px] font-normal text-[var(--text-secondary)]">
                        read only
                      </span>
                    ) : null}
                  </div>
                  {t.description ? (
                    <div className="line-clamp-1 text-[12px] text-[var(--text-secondary)]">
                      {t.description}
                    </div>
                  ) : null}
                </div>
                <Switch
                  checked={!off.has(t.name)}
                  aria-labelledby={`t-${t.name}`}
                  onCheckedChange={(on) =>
                    setOff((s) => {
                      const n = new Set(s);
                      on ? n.delete(t.name) : n.add(t.name);
                      return n;
                    })
                  }
                />
              </li>
            ))}
          </ul>
          <div className="mt-5 flex gap-2">
            <Button variant="primary" onClick={save} loading={saving}>
              Save
            </Button>
            <Button asChild variant="subtle">
              <Link href={base}>Cancel</Link>
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
