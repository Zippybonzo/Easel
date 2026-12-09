"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPut } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button, iconButtonClass } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Copy, MoreHorizontal, Network, Pencil, Plus, RefreshCw, Trash2 } from "@/ui/icons";
import { Checkbox, Input, Switch } from "@/ui/inputs";
import { Menu, MenuContent, MenuTrigger } from "@/ui/menu";
import { MenuEntries } from "@/ui/menu-entries";
import { PanelError } from "@/ui/panel-error";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { CalendarFeedsList } from "../../calendar/feeds-list";
import { GrafanaSettings } from "./grafana";
import { useSettingsNav } from "./nav-context";
import {
  SettingsEmpty,
  SettingsRow,
  SettingsSecret,
  SettingsSection,
  SettingsSkeleton,
  SettingsTag,
} from "./primitives";

export type Webhook = {
  id: string;
  name: string;
  url: string;
  events: string[];
  enabled: boolean;
  secretHint: string;
  createdAt: string;
  lastDeliveryAt: string | null;
  lastStatus: number | null;
  lastError: string | null;
  lastEvent: string | null;
  failureCount: number;
};

export const WEBHOOK_EVENTS: { value: string; label: string; description: string }[] = [
  { value: "page.created", label: "Page created", description: "A page is added to a teamspace." },
  {
    value: "page.updated",
    label: "Page updated",
    description: "A page is renamed, moved, restored, locked or gets a new icon or cover.",
  },
  { value: "page.deleted", label: "Page deleted", description: "A page is moved to the trash." },
  { value: "row.created", label: "Row created", description: "A row is added to a database." },
  {
    value: "row.updated",
    label: "Row updated",
    description: "A database row’s properties change.",
  },
  {
    value: "comment.created",
    label: "Comment added",
    description: "Someone comments on a page.",
  },
];

const eventLabel = (value: string) => WEBHOOK_EVENTS.find((e) => e.value === value)?.label ?? value;

function DeliveryStatus({ hook }: { hook: Webhook }) {
  if (!hook.lastDeliveryAt) return <span>No deliveries yet</span>;
  const ok = hook.lastStatus !== null && hook.lastStatus >= 200 && hook.lastStatus < 300;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span
        aria-hidden
        className={cn(
          "h-1.5 w-1.5 shrink-0 rounded-full",
          ok ? "bg-[var(--color-text-green)]" : "bg-[var(--danger)]",
        )}
      />
      <span className="truncate tabular-nums">
        {ok ? `Delivered ${hook.lastStatus}` : (hook.lastError ?? "Failed")} ·{" "}
        {relativeTime(hook.lastDeliveryAt)}
        {hook.lastEvent === "ping" ? " (test)" : ""}
      </span>
    </span>
  );
}

function EventPicker({
  value,
  onChange,
  idPrefix,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  idPrefix: string;
}) {
  return (
    <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
      {WEBHOOK_EVENTS.map((event) => {
        const id = `${idPrefix}-${event.value}`;
        return (
          <label key={event.value} htmlFor={id} className="flex cursor-pointer items-start gap-2">
            <Checkbox
              id={id}
              className="mt-0.5"
              checked={value.includes(event.value)}
              onCheckedChange={(on) =>
                onChange(on ? [...value, event.value] : value.filter((v) => v !== event.value))
              }
            />
            <span className="min-w-0">
              <span className="block text-[14px]">{event.label}</span>
              <span className="block text-[12px] text-[var(--text-secondary)]">
                {event.description}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

export function WebhooksManager() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [hooks, setHooks] = useState<Webhook[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ name: "", url: "", events: ["page.created"] });
  const [saving, setSaving] = useState(false);
  const [secret, setSecret] = useState<{ id: string; value: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  // A failed first load says so, with a retry; a failed refresh keeps the list already shown.
  const load = () => {
    setLoadError(false);
    apiGet<{ webhooks: Webhook[] }>("/api/workspace/webhooks")
      .then((r) => setHooks(r.webhooks))
      .catch(() => setLoadError(true));
  };
  useEffect(() => {
    load();
  }, []);

  const replace = (hook: Webhook) =>
    setHooks((prev) => (prev ?? []).map((h) => (h.id === hook.id ? hook : h)));

  const patch = async (hook: Webhook, body: Record<string, unknown>) => {
    try {
      const res = await apiPatch<{ webhook: Webhook; secret?: string }>(
        `/api/workspace/webhooks/${hook.id}`,
        body,
      );
      replace(res.webhook);
      if (res.secret) setSecret({ id: hook.id, value: res.secret });
      return true;
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not update the webhook", { tone: "error" });
      return false;
    }
  };

  const test = async (hook: Webhook) => {
    setTesting(hook.id);
    try {
      const res = await apiPost<{
        result: { ok: boolean; error: string | null };
        webhook: Webhook;
      }>(`/api/workspace/webhooks/${hook.id}/test`);
      replace(res.webhook);
      toast(res.result.ok ? "Test delivered" : (res.result.error ?? "Test failed"), {
        tone: res.result.ok ? "success" : "error",
      });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not send the test", { tone: "error" });
    } finally {
      setTesting(null);
    }
  };

  const remove = async (hook: Webhook) => {
    const ok = await confirm({
      title: `Delete the webhook “${hook.name}”?`,
      description: "Deliveries to its URL stop right away.",
      confirmLabel: "Delete webhook",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/workspace/webhooks/${hook.id}`);
      setHooks((prev) => (prev ?? []).filter((h) => h.id !== hook.id));
      toast("Webhook deleted");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not delete the webhook", { tone: "error" });
    }
  };

  const rollSecret = async (hook: Webhook) => {
    const ok = await confirm({
      title: `Roll the signing secret for “${hook.name}”?`,
      description: "The current secret stops working right away, so update your endpoint next.",
      confirmLabel: "Roll secret",
    });
    if (ok) await patch(hook, { rollSecret: true });
  };

  const copyUrl = (hook: Webhook) =>
    navigator.clipboard
      .writeText(hook.url)
      .then(() => toast("URL copied"))
      .catch(() => toast("Could not copy the URL", { tone: "error" }));

  const create = async () => {
    setSaving(true);
    try {
      const res = await apiPost<{ webhook: Webhook; secret: string }>(
        "/api/workspace/webhooks",
        draft,
      );
      setHooks((prev) => [res.webhook, ...(prev ?? [])]);
      setSecret({ id: res.webhook.id, value: res.secret });
      setCreating(false);
      setDraft({ name: "", url: "", events: ["page.created"] });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not create the webhook", { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsSection
      title="Webhooks"
      description="Easel sends a signed POST to your URL when something happens in a teamspace. Private pages are never sent."
      actions={
        creating ? null : (
          <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
            <Plus size={14} /> New webhook
          </Button>
        )
      }
    >
      {creating ? (
        <form
          className="easel-fade flex flex-col gap-3 border-b border-[var(--border)] py-4"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              autoFocus
              placeholder="Name, like Zapier or Analytics"
              aria-label="Webhook name"
              className="sm:w-[220px]"
              value={draft.name}
              maxLength={80}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            />
            <Input
              placeholder="https://example.com/easel-webhook"
              aria-label="Endpoint URL"
              type="url"
              required
              className="flex-1"
              value={draft.url}
              onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
            />
          </div>
          <EventPicker
            idPrefix="new-webhook"
            value={draft.events}
            onChange={(events) => setDraft((d) => ({ ...d, events }))}
          />
          <div className="flex items-center justify-end gap-2">
            <Button size="sm" variant="subtle" disabled={saving} onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              type="submit"
              loading={saving}
              disabled={!draft.url.trim() || !draft.events.length}
            >
              Create webhook
            </Button>
          </div>
        </form>
      ) : null}

      {hooks === null && loadError ? (
        <PanelError title="Couldn’t load webhooks" onRetry={load} />
      ) : hooks === null ? (
        <SettingsSkeleton rows={2} table />
      ) : hooks.length ? (
        <div className="flex flex-col">
          {hooks.map((hook) => (
            <div key={hook.id} className="border-b border-[var(--border)] py-3 last:border-b-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-settings-row>
                <div className="min-w-[200px] flex-1">
                  <div className="flex items-center gap-2 text-[14px] font-medium leading-5">
                    <span className="truncate">{hook.name}</span>
                    {!hook.enabled ? <SettingsTag>Paused</SettingsTag> : null}
                  </div>
                  <div className="truncate font-mono text-[12px] leading-[18px] text-[var(--text-secondary)]">
                    {hook.url}
                  </div>
                  <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 text-[12px] leading-4 text-[var(--text-secondary)]">
                    <span className="truncate">{hook.events.map(eventLabel).join(", ")}</span>
                    <DeliveryStatus hook={hook} />
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  loading={testing === hook.id}
                  onClick={() => void test(hook)}
                >
                  Send test
                </Button>
                <label htmlFor={`webhook-enabled-${hook.id}`} className="sr-only">
                  Deliver events to {hook.name}
                </label>
                <Switch
                  id={`webhook-enabled-${hook.id}`}
                  checked={hook.enabled}
                  onCheckedChange={(v) => void patch(hook, { enabled: v })}
                />
                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      className={cn(iconButtonClass, "data-[state=open]:bg-[var(--bg-hover)]")}
                      aria-label={`More actions for ${hook.name}`}
                    >
                      <MoreHorizontal size={16} />
                    </button>
                  </MenuTrigger>
                  <MenuContent align="end">
                    <MenuEntries
                      entries={[
                        {
                          type: "item",
                          label: "Edit",
                          icon: <Pencil size={15} />,
                          onSelect: () => setEditing(hook.id),
                        },
                        {
                          type: "item",
                          label: "Copy URL",
                          icon: <Copy size={15} />,
                          onSelect: () => void copyUrl(hook),
                        },
                        {
                          type: "item",
                          label: "Roll signing secret",
                          icon: <RefreshCw size={15} />,
                          onSelect: () => void rollSecret(hook),
                        },
                        { type: "separator" },
                        {
                          type: "item",
                          label: "Delete webhook",
                          icon: <Trash2 size={15} />,
                          danger: true,
                          onSelect: () => void remove(hook),
                        },
                      ]}
                    />
                  </MenuContent>
                </Menu>
              </div>
              {secret?.id === hook.id ? (
                <SettingsSecret
                  title="Signing secret"
                  hint="Copy it now. Easel will not show it again."
                  value={secret.value}
                  onDone={() => setSecret(null)}
                />
              ) : null}
              {editing === hook.id ? (
                <WebhookEditor
                  hook={hook}
                  onCancel={() => setEditing(null)}
                  onSave={async (body) => {
                    if (await patch(hook, body)) setEditing(null);
                  }}
                />
              ) : null}
            </div>
          ))}
        </div>
      ) : creating ? null : (
        <SettingsEmpty
          icon={<Network size={16} />}
          description="Add one to send page, row and comment events to another service."
        >
          No webhooks yet
        </SettingsEmpty>
      )}
    </SettingsSection>
  );
}

function WebhookEditor({
  hook,
  onCancel,
  onSave,
}: {
  hook: Webhook;
  onCancel: () => void;
  onSave: (body: { name: string; url: string; events: string[] }) => Promise<void>;
}) {
  const [name, setName] = useState(hook.name);
  const [url, setUrl] = useState(hook.url);
  const [events, setEvents] = useState(hook.events);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="easel-fade mt-3 flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await onSave({ name, url, events });
        setSaving(false);
      }}
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          aria-label="Webhook name"
          className="sm:w-[220px]"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
        />
        <Input
          aria-label="Endpoint URL"
          type="url"
          required
          className="flex-1"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </div>
      <EventPicker idPrefix={`edit-${hook.id}`} value={events} onChange={setEvents} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="subtle" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          variant="primary"
          type="submit"
          loading={saving}
          disabled={!url.trim() || !events.length}
        >
          Save changes
        </Button>
      </div>
    </form>
  );
}

function DiscordChannelHook() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [hook, setHook] = useState<{ configured: boolean; hint: string | null } | null>(null);
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);

  const sendTest = async () => {
    setTesting(true);
    const res = await apiPost<{ ok: boolean }>("/api/workspace/webhook/test").catch(() => ({
      ok: false,
    }));
    setTesting(false);
    toast(res.ok ? "Test message sent" : "Discord did not accept the message", {
      tone: res.ok ? "success" : "error",
    });
  };

  const remove = async () => {
    const ok = await confirm({
      title: "Remove the Discord channel webhook?",
      description: "New form responses stop posting to the channel.",
      confirmLabel: "Remove webhook",
    });
    if (!ok) return;
    setRemoving(true);
    try {
      await apiDelete("/api/workspace/webhook");
      setHook({ configured: false, hint: null });
      toast("Discord webhook removed");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not remove the webhook", { tone: "error" });
    } finally {
      setRemoving(false);
    }
  };

  useEffect(() => {
    apiGet<{ configured: boolean; hint: string | null }>("/api/workspace/webhook")
      .then((o) => setHook({ configured: o.configured, hint: o.hint }))
      .catch(() => setHook({ configured: false, hint: null }));
  }, []);

  if (!hook) return <SettingsSkeleton rows={1} />;

  return (
    <>
      <SettingsRow
        label="Form responses channel"
        description={
          hook.configured ? (
            <>
              New form responses post to a Discord channel through a webhook ending in{" "}
              <code className="font-mono">{hook.hint}</code>.
            </>
          ) : (
            "Post new form responses to a Discord channel. Paste a channel webhook URL from Discord’s channel settings."
          )
        }
        control={
          hook.configured ? (
            <>
              <Button size="sm" variant="outline" loading={testing} onClick={() => void sendTest()}>
                Send test
              </Button>
              <Button size="sm" variant="danger" loading={removing} onClick={() => void remove()}>
                Remove
              </Button>
            </>
          ) : null
        }
      />
      <form
        className="flex max-w-[520px] items-center gap-2 pb-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          try {
            const res = await apiPut<{ configured: boolean; hint: string }>(
              "/api/workspace/webhook",
              { url: url.trim() },
            );
            setHook({ configured: res.configured, hint: res.hint });
            setUrl("");
            toast("Discord webhook saved");
          } catch (err) {
            toast(err instanceof ApiError ? err.message : "Could not save the webhook", {
              tone: "error",
            });
          } finally {
            setSaving(false);
          }
        }}
      >
        <Input
          type="password"
          autoComplete="off"
          aria-label="Discord channel webhook URL"
          placeholder="https://discord.com/api/webhooks/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <Button size="md" variant="outline" type="submit" loading={saving} disabled={!url.trim()}>
          {hook.configured ? "Replace webhook" : "Save webhook"}
        </Button>
      </form>
    </>
  );
}

export function ConnectionsSettings({ canManage }: { canManage: boolean }) {
  const go = useSettingsNav();
  return (
    <>
      {canManage ? <WebhooksManager /> : null}
      {canManage ? (
        <SettingsSection
          title="Grafana"
          description="Embed Prometheus charts from your Grafana in pages."
          id="grafana"
        >
          <GrafanaSettings />
        </SettingsSection>
      ) : null}
      {canManage ? (
        <SettingsSection title="Discord" description="Easel’s Discord bot and channel posts.">
          <DiscordChannelHook />
        </SettingsSection>
      ) : null}
      <SettingsSection title="Calendar links">
        <div className="py-2" data-settings-row>
          <CalendarFeedsList />
        </div>
      </SettingsSection>
      <SettingsSection title="API tokens">
        <SettingsRow
          label="Personal API tokens"
          description="Scripts and tools that call the Easel API as you."
          control={
            <Button size="sm" variant="outline" onClick={() => go("developer")}>
              Open Developer
            </Button>
          }
        />
      </SettingsSection>
    </>
  );
}
