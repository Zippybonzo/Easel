"use client";

import { useAi } from "@/ai/context";
import { ApiError, apiPatch, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import {
  CONNECTION_PRESETS,
  type ConnectionPreset,
  presetById,
} from "@/server/ai/connections/presets";
import {
  HubBadge,
  HubCard,
  HubGallery,
  HubHeader,
  HubList,
  HubRow,
  HubSection,
  PropertyList,
  PropertyRow,
} from "@/ui/ai/hub/kit";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { ArrowLeft, Check, ExternalLink, Globe, Lock, Plug, Users, X } from "@/ui/icons";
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

const backClass =
  "easel-hover -ml-2 inline-flex h-8 items-center gap-1 rounded-[8px] px-2 text-[14px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]";

/** Preset gallery, then the guided steps, a token field, a test, the tool list, and Save. */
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
        <div className="pt-6">
          <Link href={base} className={backClass}>
            <ArrowLeft size={14} /> Connected tools
          </Link>
        </div>
        <HubHeader
          className="pt-4 sm:pt-6"
          icon={<Plug size={36} className="text-[var(--text-secondary)]" />}
          title="Connect a tool"
          description="Choose what to connect. Setup takes about two minutes."
        />
        <HubGallery className="ai-rise">
          {CONNECTION_PRESETS.map((p) => (
            <HubCard
              key={p.id}
              icon={<PresetGlyph preset={p.id} name={p.name} />}
              title={p.name}
              description={p.blurb}
              onClick={() => pick(p)}
              footer={<span className={SUPPORT[p.support].tone}>{SUPPORT[p.support].label}</span>}
            />
          ))}
        </HubGallery>
      </>
    );

  const http = preset.kind === "http";
  const canTest =
    !!name.trim() && !!url.trim() && (!http || (!!toolName.trim() && !!toolDesc.trim()));
  return (
    <>
      <div className="pt-6">
        <button
          type="button"
          onClick={() => {
            setPreset(null);
            setTested(null);
            setMessage(null);
          }}
          className={backClass}
        >
          <ArrowLeft size={14} /> All tools
        </button>
      </div>
      <HubHeader
        className="pt-4 sm:pt-6"
        icon={<PresetGlyph preset={preset.id} name={preset.name} size={48} />}
        title={`Connect ${preset.name}`}
        description={preset.blurb}
      />

      <HubSection
        title={
          <span className="flex items-center gap-2">
            Before you start
            {preset.support !== "token" ? (
              <HubBadge tone={preset.support === "maybe" ? "attention" : "neutral"}>
                {SUPPORT[preset.support].label}
              </HubBadge>
            ) : null}
          </span>
        }
      >
        <div className="px-2">
          <p className="text-[14px] font-medium leading-[1.5]">{preset.auth}</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-[14px] leading-[1.5] text-[var(--text-secondary)]">
            {preset.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <a
            href={preset.docsUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex min-h-8 items-center gap-1 text-[14px] text-[var(--accent-text)] hover:underline"
          >
            {preset.name} docs <ExternalLink size={12} />
          </a>
        </div>
      </HubSection>

      <HubSection title="Settings" className="mt-8">
        <PropertyList>
          <PropertyRow label={<label htmlFor="conn-name">Name</label>}>
            <Input
              id="conn-name"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
            />
          </PropertyRow>
          <PropertyRow
            icon={<Globe size={14} />}
            label={<label htmlFor="conn-url">{http ? "Endpoint address" : "Server address"}</label>}
            hint={http ? "An https address you run." : undefined}
          >
            <Input
              id="conn-url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setTested(null);
              }}
              placeholder={http ? "https://my-worker.example.workers.dev/lookup" : "https://…/mcp"}
              inputMode="url"
              autoComplete="off"
            />
          </PropertyRow>
          <PropertyRow
            icon={<Lock size={14} />}
            label={<label htmlFor="conn-token">{preset.tokenLabel}</label>}
            hint="It goes straight to the server and is stored encrypted. It is never shown again, and never typed into a chat."
          >
            <Input
              id="conn-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setTested(null);
              }}
              placeholder="Paste it here"
            />
          </PropertyRow>
          {preset.id === "custom_mcp" || http ? (
            <PropertyRow label={<label htmlFor="conn-header">Header name</label>} hint="Optional.">
              <Input
                id="conn-header"
                value={header}
                onChange={(e) => setHeader(e.target.value)}
                placeholder="Authorization (default). Or X-Api-Key"
              />
            </PropertyRow>
          ) : null}
          <PropertyRow icon={<Users size={14} />} label="Who can use it">
            <Select
              className="h-8 w-[240px]"
              aria-label="Who can use it"
              value={scope}
              onValueChange={(v) => setScope(v as "workspace" | "personal")}
              options={[
                ...(ai.canBuild
                  ? [{ value: "workspace", label: "Everyone in the workspace" }]
                  : []),
                { value: "personal", label: "Just me" },
              ]}
            />
          </PropertyRow>
        </PropertyList>
      </HubSection>

      {http ? (
        <HubSection
          title="Your tool"
          className="mt-8"
          description="This is your own code as a tool. Easel calls an https endpoint you run, for example on your own Cloudflare Worker, with the arguments below as JSON. The code runs on your infrastructure, not on Easel. Testing sends one empty request with an x-easel-test header."
        >
          <PropertyList>
            <PropertyRow label={<label htmlFor="conn-tool">Tool name</label>}>
              <Input
                id="conn-tool"
                value={toolName}
                onChange={(e) => setToolName(e.target.value.replace(/[^A-Za-z0-9_-]/g, "_"))}
                placeholder="lookup_order"
                maxLength={64}
              />
            </PropertyRow>
            <PropertyRow label={<label htmlFor="conn-desc">What it does</label>}>
              <Textarea
                id="conn-desc"
                className="min-h-[64px]"
                value={toolDesc}
                onChange={(e) => setToolDesc(e.target.value)}
                placeholder="Looks up an order’s status by its id."
                maxLength={1000}
              />
            </PropertyRow>
            <PropertyRow label="Method">
              <Select
                className="h-8 w-[200px]"
                aria-label="Method"
                value={method}
                onValueChange={(v) => setMethod(v as "GET" | "POST")}
                options={[
                  { value: "POST", label: "POST (JSON body)" },
                  { value: "GET", label: "GET (query string)" },
                ]}
              />
            </PropertyRow>
            <PropertyRow
              label={<label htmlFor="conn-schema">Arguments</label>}
              hint="A JSON schema."
            >
              <Textarea
                id="conn-schema"
                className="min-h-[150px] font-mono text-[12px] leading-[18px]"
                value={schema}
                onChange={(e) => setSchema(e.target.value)}
                spellCheck={false}
              />
            </PropertyRow>
          </PropertyList>
        </HubSection>
      ) : null}

      <div className="mt-6 flex flex-wrap items-center gap-3 px-1">
        <Button
          variant={tested ? "outline" : "primary"}
          onClick={test}
          loading={testing}
          disabled={!canTest}
        >
          {tested ? "Test again" : "Test connection"}
        </Button>
        <span aria-live="polite" className="text-[14px]">
          {testing ? (
            <span className="text-[var(--text-secondary)]">Connecting…</span>
          ) : message ? (
            <span role="alert" className="flex items-start gap-1.5 text-[var(--danger-text)]">
              <X size={14} className="mt-[4px] shrink-0" />
              {message}
            </span>
          ) : tested ? (
            <span className="flex items-center gap-1.5 text-[var(--color-text-green)]">
              <Check size={14} />
              Connected. {tested.length} {tested.length === 1 ? "tool" : "tools"} found.
            </span>
          ) : null}
        </span>
      </div>

      {tested ? (
        <HubSection
          className="ai-rise mt-8"
          title="Tools"
          description="Switch off any an agent should never use. Tools that only read can run for people who can’t edit."
        >
          <HubList>
            {tested.map((t) => (
              <HubRow
                key={t.name}
                title={<span id={`t-${t.name}`}>{t.name}</span>}
                description={t.description || undefined}
                meta={
                  <span className="flex items-center gap-3">
                    {t.readOnly ? <HubBadge>Read only</HubBadge> : null}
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
                  </span>
                }
              />
            ))}
          </HubList>
          <div className="mt-5 flex gap-2 px-1">
            <Button variant="primary" onClick={save} loading={saving}>
              Save
            </Button>
            <Button asChild variant="subtle">
              <Link href={base}>Cancel</Link>
            </Button>
          </div>
        </HubSection>
      ) : null}
    </>
  );
}
