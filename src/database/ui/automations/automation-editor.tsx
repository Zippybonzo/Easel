"use client";

import { ApiError, apiGet } from "@/lib/fetcher";
import { isDiscordWebhookUrl } from "@/server/automations/logic";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Icon } from "@/ui/icon";
import {
  Bell,
  Database,
  MessageSquare,
  Plus,
  SlidersHorizontal,
  Trash2,
  Workflow,
  X,
} from "@/ui/icons";
import { Checkbox, Input, Select, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { useEffect, useRef, useState } from "react";
import { propertyType } from "../../properties/registry";
import { filterOperatorLabels, unaryOperators } from "../../properties/registry.types";
import type { FilterOperator } from "../../properties/registry.types";
import type { DatabaseDTO, FilterGroup, PropertyDTO } from "../../types";
import { DatabaseContext, useDatabase } from "../context";
import { RunOperationAction } from "../data-ops/automation-action";
import { ConditionRow, OperandInput, defaultOperand } from "../filter-editor";
import { propertyIconOf, propertyIcons } from "../layout-meta";
import {
  type AutomationDraft,
  type DraftAction,
  type Trigger,
  createAutomation,
  defaultTimezone,
  updateAutomation,
} from "./api";
import { WEEKDAYS, hourLabel } from "./summary";
import { ValuesEditor, triggerProperties } from "./value-spec-editor";

const VARIABLES = ["Page", "Author", "Database", "Link"];

const label = "text-[12px] font-medium text-[var(--text-tertiary)]";

// A full-width select in a stacked form takes the Input's surface so the two line up.
const fieldSelectClass =
  "h-8 w-full justify-between overflow-hidden bg-[var(--bg-input)] shadow-[inset_0_0_0_1px_var(--border)]";

const addRowClass =
  "easel-hover flex h-7 items-center gap-1.5 self-start rounded-[6px] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]";

function Section({
  title,
  hint,
  children,
}: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div>
        <h3 className={label}>{title}</h3>
        {hint ? (
          <p className="mt-0.5 text-[12px] leading-[16px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {hint}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function RemoveButton({ onClick, name }: { onClick: () => void; name: string }) {
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      onClick={onClick}
      className="easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]"
    >
      <Trash2 size={14} />
    </button>
  );
}

function AddRow({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} className={addRowClass}>
      <Plus size={14} />
      {children}
    </button>
  );
}

function TriggerRow({
  trigger,
  properties,
  onChange,
  onRemove,
}: {
  trigger: Trigger;
  properties: PropertyDTO[];
  onChange: (trigger: Trigger) => void;
  onRemove: () => void;
}) {
  const options = triggerProperties(properties);
  const change = (type: string) => {
    if (type === "page_added") onChange({ type: "page_added" });
    else if (type === "property_edited") {
      const first = options[0];
      if (first) onChange({ type: "property_edited", propertyId: first.id });
    } else
      onChange({
        type: "schedule",
        frequency: type === "weekly" ? "weekly" : "daily",
        hour: 9,
        weekday: 1,
        timezone: defaultTimezone(),
      });
  };
  const kind = trigger.type === "schedule" ? trigger.frequency : trigger.type;
  const property =
    trigger.type === "property_edited"
      ? properties.find((p) => p.id === trigger.propertyId)
      : undefined;
  const operators = property ? propertyType(property.type).filterOperators : [];

  return (
    <div className="flex items-start gap-1">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1">
          <Select
            className="w-[170px]"
            value={kind}
            onValueChange={change}
            options={[
              { value: "page_added", label: "Page added" },
              ...(options.length ? [{ value: "property_edited", label: "Property edited" }] : []),
              { value: "daily", label: "Every day" },
              { value: "weekly", label: "Every week" },
            ]}
          />
          {trigger.type === "property_edited" ? (
            <Select
              className="w-[160px]"
              value={trigger.propertyId}
              onValueChange={(propertyId) => onChange({ type: "property_edited", propertyId })}
              options={options.map((p) => ({
                value: p.id,
                label: p.name,
                icon: <Icon name={propertyIconOf(p)} size={14} />,
              }))}
            />
          ) : null}
          {trigger.type === "schedule" ? (
            <>
              {trigger.frequency === "weekly" ? (
                <Select
                  className="w-[120px]"
                  value={String(trigger.weekday ?? 1)}
                  onValueChange={(v) => onChange({ ...trigger, weekday: Number(v) })}
                  options={WEEKDAYS.map((name, i) => ({ value: String(i), label: name }))}
                />
              ) : null}
              <span className="text-[14px] text-[var(--text-secondary)]">at</span>
              <Select
                className="w-[110px]"
                value={String(trigger.hour)}
                onValueChange={(v) => onChange({ ...trigger, hour: Number(v) })}
                options={Array.from({ length: 24 }, (_, hour) => ({
                  value: String(hour),
                  label: hourLabel(hour),
                }))}
              />
              <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                {trigger.timezone}
              </span>
            </>
          ) : null}
        </div>
        {trigger.type === "property_edited" && property ? (
          <div className="flex flex-wrap items-center gap-1 pl-1">
            <Select
              className="w-[150px]"
              value={trigger.to ? "to" : "any"}
              onValueChange={(mode) =>
                onChange({
                  ...trigger,
                  to:
                    mode === "any"
                      ? null
                      : {
                          operator: operators[0] ?? "is",
                          value: defaultOperand(property),
                        },
                })
              }
              options={[
                { value: "any", label: "To any value" },
                { value: "to", label: "Only when it…" },
              ]}
            />
            {trigger.to ? (
              <>
                <Select
                  className="w-[130px]"
                  value={trigger.to.operator}
                  onValueChange={(operator) =>
                    onChange({ ...trigger, to: { ...trigger.to!, operator } })
                  }
                  options={operators.map((op) => ({ value: op, label: filterOperatorLabels[op] }))}
                />
                {!unaryOperators.includes(trigger.to.operator as FilterOperator) ? (
                  <OperandInput
                    property={property}
                    value={trigger.to.value}
                    onChange={(value) => onChange({ ...trigger, to: { ...trigger.to!, value } })}
                  />
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      <RemoveButton name="Remove trigger" onClick={onRemove} />
    </div>
  );
}

function ConditionsEditor({
  filter,
  properties,
  onChange,
}: {
  filter: FilterGroup | null;
  properties: PropertyDTO[];
  onChange: (filter: FilterGroup | null) => void;
}) {
  const group: FilterGroup = filter ?? { op: "and", conditions: [] };
  const usable = properties.filter((p) => p.type !== "button");
  const add = () => {
    const property = usable[0];
    if (!property) return;
    onChange({
      ...group,
      conditions: [
        ...group.conditions,
        {
          property: property.id,
          operator: propertyType(property.type).filterOperators[0] ?? "is",
          value: defaultOperand(property),
        },
      ],
    });
  };
  return (
    <div className="flex flex-col">
      {group.conditions.map((condition, index) => (
        <ConditionRow
          key={index}
          index={index}
          condition={condition}
          properties={usable}
          conjunction={group.op}
          onConjunctionChange={(op) => onChange({ ...group, op })}
          onChange={(next) =>
            onChange({
              ...group,
              conditions: group.conditions.map((c, i) => (i === index ? next : c)),
            })
          }
          onRemove={() =>
            onChange({ ...group, conditions: group.conditions.filter((_, i) => i !== index) })
          }
          depth={0}
        />
      ))}
      <AddRow onClick={add}>Add condition</AddRow>
    </div>
  );
}

function ActionCard({
  icon,
  title,
  onRemove,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-[8px] p-3 shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="mb-2 flex items-center gap-2 text-[14px] font-medium">
        <span className="flex shrink-0 text-[var(--text-secondary)]">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <RemoveButton name="Remove action" onClick={onRemove} />
      </div>
      <div className="flex flex-col gap-2">{children}</div>
    </div>
  );
}

function TemplateField({
  value,
  onChange,
  variables,
  rows = 3,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  variables: string[];
  rows?: number;
  placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const insert = (name: string) => {
    const el = ref.current;
    const token = `{{${name}}}`;
    if (!el) return onChange(`${value}${token}`);
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    onChange(`${value.slice(0, start)}${token}${value.slice(end)}`);
    requestAnimationFrame(() => {
      el.focus();
      const at = start + token.length;
      el.setSelectionRange(at, at);
    });
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Textarea
        ref={ref}
        rows={rows}
        value={value}
        aria-label="Message"
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-[12px] text-[var(--text-tertiary)]">Insert</span>
        {variables.map((name) => (
          <button
            key={name}
            type="button"
            title={`Insert {{${name}}}`}
            onClick={() => insert(name)}
            className="easel-hover h-5 max-w-[160px] truncate rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

function AddPageAction({
  action,
  onChange,
  variables,
}: {
  action: Extract<DraftAction, { type: "add_page" }>;
  onChange: (action: DraftAction) => void;
  variables: string[];
}) {
  const outer = useDatabase();
  const [databases, setDatabases] = useState<{ id: string; title: string }[] | null>(null);
  const [target, setTarget] = useState<DatabaseDTO | null>(null);

  useEffect(() => {
    apiGet<{ databases: { id: string; title: string }[] }>("/api/databases")
      .then((res) => setDatabases(res.databases))
      .catch(() => setDatabases([]));
  }, []);

  useEffect(() => {
    setTarget(null);
    if (!action.databaseId) return;
    if (action.databaseId === outer.database.pageId) return setTarget(outer.database);
    let live = true;
    apiGet<DatabaseDTO>(`/api/databases/${action.databaseId}`)
      .then((db) => live && setTarget(db))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [action.databaseId, outer.database]);

  return (
    <>
      <Select
        value={action.databaseId}
        onValueChange={(databaseId) => onChange({ ...action, databaseId, values: {} })}
        options={(databases ?? []).map((d) => ({ value: d.id, label: d.title || "Untitled" }))}
        placeholder={databases ? "Choose a database" : "Loading…"}
        disabled={!databases}
        className={fieldSelectClass}
      />
      <Input
        aria-label="Page title"
        placeholder="Page title (optional)"
        value={action.title ?? ""}
        onChange={(e) => onChange({ ...action, title: e.target.value })}
      />
      {target ? (
        <DatabaseContext.Provider value={{ ...outer, database: target }}>
          <ValuesEditor
            properties={target.properties}
            values={action.values}
            onChange={(values) => onChange({ ...action, values })}
            addLabel="Set a property"
          />
        </DatabaseContext.Provider>
      ) : action.databaseId ? (
        <p className="text-[13px] text-[var(--text-secondary)]">Loading properties…</p>
      ) : null}
      <p className="text-[12px] leading-[16px] text-[var(--text-secondary)] [text-wrap:pretty]">
        The title can use {variables.map((v) => `{{${v}}}`).join(", ")} and property names.
      </p>
    </>
  );
}

function NotifyAction({
  action,
  properties,
  onChange,
  variables,
}: {
  action: Extract<DraftAction, { type: "notify" }>;
  properties: PropertyDTO[];
  onChange: (action: DraftAction) => void;
  variables: string[];
}) {
  const { members } = useDatabase();
  const people = properties.filter((p) => p.type === "person");
  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  return (
    <>
      <div className="flex flex-col gap-1">
        <span className={label}>People</span>
        {people.map((p) => (
          <label key={p.id} className="flex min-h-7 cursor-pointer items-center gap-2 text-[14px]">
            <Checkbox
              checked={action.propertyIds.includes(p.id)}
              onCheckedChange={() =>
                onChange({ ...action, propertyIds: toggle(action.propertyIds, p.id) })
              }
            />
            People in {p.name}
          </label>
        ))}
        <label className="flex min-h-7 cursor-pointer items-center gap-2 text-[14px]">
          <Checkbox
            checked={action.author === true}
            onCheckedChange={(v) => onChange({ ...action, author: v === true })}
          />
          The person who triggered it
        </label>
      </div>
      <div className="flex flex-col gap-1">
        <span className={label}>Specific members</span>
        <div className="flex flex-wrap items-center gap-1">
          {action.userIds.map((id) => {
            const name = members.find((m) => m.id === id)?.name ?? "Former member";
            return (
              <span
                key={id}
                className="inline-flex h-6 max-w-full items-center gap-0.5 rounded-[6px] bg-[var(--bg-hover)] pl-2 pr-0.5 text-[13px]"
              >
                <span className="truncate">{name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${name}`}
                  className="easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
                  onClick={() =>
                    onChange({ ...action, userIds: action.userIds.filter((x) => x !== id) })
                  }
                >
                  <X size={14} />
                </button>
              </span>
            );
          })}
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className="easel-hover flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]"
              >
                <Plus size={14} /> Add
              </button>
            </MenuTrigger>
            <MenuContent className="max-h-[260px] w-[220px] overflow-y-auto">
              {members
                .filter((m) => !action.userIds.includes(m.id))
                .map((m) => (
                  <MenuItem
                    key={m.id}
                    onSelect={() => onChange({ ...action, userIds: [...action.userIds, m.id] })}
                  >
                    {m.name}
                  </MenuItem>
                ))}
              {members.every((m) => action.userIds.includes(m.id)) ? (
                <p className="px-2 py-1.5 text-[13px] text-[var(--text-secondary)]">
                  Everyone is already added.
                </p>
              ) : null}
            </MenuContent>
          </Menu>
        </div>
      </div>
      <TemplateField
        value={action.message ?? ""}
        rows={2}
        placeholder="Message (defaults to the automation name)"
        variables={variables}
        onChange={(message) => onChange({ ...action, message })}
      />
    </>
  );
}

function DiscordAction({
  action,
  onChange,
  variables,
  workspaceWebhook,
}: {
  action: Extract<DraftAction, { type: "discord" }>;
  onChange: (action: DraftAction) => void;
  variables: string[];
  workspaceWebhook: boolean;
}) {
  const kept = action.target === "custom" && action.keepUrl && !action.url;
  const invalid =
    action.target === "custom" && !kept && !!action.url && !isDiscordWebhookUrl(action.url);
  return (
    <>
      <Select
        className={fieldSelectClass}
        value={action.target}
        onValueChange={(target) =>
          onChange({
            type: "discord",
            target: target as "workspace" | "custom",
            message: action.message,
          })
        }
        options={[
          { value: "workspace", label: "Workspace Discord webhook" },
          { value: "custom", label: "A different webhook URL" },
        ]}
      />
      {action.target === "workspace" && !workspaceWebhook ? (
        <p className="text-[12px] leading-[16px] text-[var(--danger-text)] [text-wrap:pretty]">
          This workspace has no Discord webhook yet. Add one in workspace settings, or use a
          different webhook URL.
        </p>
      ) : null}
      {action.target === "custom" ? (
        kept ? (
          <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            <span className="min-w-0 truncate">{action.urlHint ?? "Webhook saved"}</span>
            <Button
              size="xs"
              variant="subtle"
              onClick={() => onChange({ ...action, keepUrl: false, url: "" })}
            >
              Replace
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <Input
              aria-label="Webhook URL"
              aria-invalid={invalid || undefined}
              placeholder="https://discord.com/api/webhooks/…"
              value={action.url ?? ""}
              onChange={(e) => onChange({ ...action, url: e.target.value, keepUrl: false })}
            />
            {invalid ? (
              <p className="text-[12px] leading-[16px] text-[var(--danger-text)]">
                Use a webhook URL from discord.com or discordapp.com.
              </p>
            ) : null}
          </div>
        )
      ) : null}
      <TemplateField
        value={action.message}
        placeholder="New page: {{Page}} by {{Author}}"
        variables={variables}
        onChange={(message) => onChange({ ...action, message })}
      />
    </>
  );
}

const newAction = (type: string, properties: PropertyDTO[]): DraftAction => {
  if (type === "set_properties") return { type, values: {} };
  if (type === "add_page") return { type, databaseId: "", values: {} };
  if (type === "run_operation") return { type, operationId: "" };
  if (type === "notify")
    return {
      type,
      propertyIds: properties
        .filter((p) => p.type === "person")
        .slice(0, 1)
        .map((p) => p.id),
      userIds: [],
    };
  return { type: "discord", target: "workspace", message: "{{Page}}: {{Link}}" };
};

export function AutomationEditor({
  databaseId,
  automationId,
  initial,
  workspaceWebhook,
  open,
  onOpenChange,
  onSaved,
}: {
  databaseId: string;
  automationId: string | null;
  initial: AutomationDraft;
  workspaceWebhook: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const { database } = useDatabase();
  const { toast } = useToast();
  const [draft, setDraft] = useState<AutomationDraft>(initial);
  const [saving, setSaving] = useState(false);
  const properties = database.properties;

  useEffect(() => {
    if (open) setDraft(initial);
  }, [open, initial]);

  const variables = [...VARIABLES, ...properties.map((p) => p.name)];
  const patchAction = (index: number, next: DraftAction) =>
    setDraft((d) => ({ ...d, actions: d.actions.map((a, i) => (i === index ? next : a)) }));

  const save = async () => {
    if (!draft.triggers.length) return toast("Add a trigger first", { tone: "error" });
    if (!draft.actions.length) return toast("Add an action first", { tone: "error" });
    setSaving(true);
    try {
      if (automationId) await updateAutomation(databaseId, automationId, draft);
      else await createAutomation(databaseId, draft);
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not save the automation", { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={680}>
        <DialogHeader title={automationId ? "Edit automation" : "New automation"} />
        <DialogBody>
          <div className="flex flex-col gap-5">
            <Input
              autoFocus={!automationId}
              aria-label="Automation name"
              placeholder="Untitled automation"
              className="h-9 text-[16px] font-medium"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />

            <Section title="When" hint="Any of these starts the automation.">
              {draft.triggers.map((trigger, index) => (
                <TriggerRow
                  key={index}
                  trigger={trigger}
                  properties={properties}
                  onChange={(next) =>
                    setDraft((d) => ({
                      ...d,
                      triggers: d.triggers.map((t, i) => (i === index ? next : t)),
                    }))
                  }
                  onRemove={() =>
                    setDraft((d) => ({ ...d, triggers: d.triggers.filter((_, i) => i !== index) }))
                  }
                />
              ))}
              {draft.triggers.length < 5 ? (
                <AddRow
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      triggers: [
                        ...d.triggers,
                        triggerProperties(properties)[0]
                          ? {
                              type: "property_edited",
                              propertyId: triggerProperties(properties)[0]!.id,
                            }
                          : { type: "page_added" },
                      ],
                    }))
                  }
                >
                  Add trigger
                </AddRow>
              ) : null}
            </Section>

            <Section
              title="Only if"
              hint="Optional. The page must match these conditions. Recurring triggers act on every matching page."
            >
              <ConditionsEditor
                filter={draft.filter}
                properties={properties}
                onChange={(filter) => setDraft({ ...draft, filter })}
              />
            </Section>

            <Section title="Do">
              {draft.actions.map((action, index) => {
                const remove = () =>
                  setDraft((d) => ({ ...d, actions: d.actions.filter((_, i) => i !== index) }));
                if (action.type === "set_properties")
                  return (
                    <ActionCard
                      key={index}
                      icon={<SlidersHorizontal size={15} />}
                      title="Set properties"
                      onRemove={remove}
                    >
                      <ValuesEditor
                        properties={properties}
                        values={action.values}
                        onChange={(values) => patchAction(index, { ...action, values })}
                        addLabel="Set a property"
                      />
                    </ActionCard>
                  );
                if (action.type === "add_page")
                  return (
                    <ActionCard
                      key={index}
                      icon={<Database size={15} />}
                      title="Add a page to a database"
                      onRemove={remove}
                    >
                      <AddPageAction
                        action={action}
                        variables={variables}
                        onChange={(next) => patchAction(index, next)}
                      />
                    </ActionCard>
                  );
                if (action.type === "notify")
                  return (
                    <ActionCard
                      key={index}
                      icon={<Bell size={15} />}
                      title="Send a notification"
                      onRemove={remove}
                    >
                      <NotifyAction
                        action={action}
                        properties={properties}
                        variables={variables}
                        onChange={(next) => patchAction(index, next)}
                      />
                    </ActionCard>
                  );
                if (action.type === "run_operation")
                  return (
                    <ActionCard
                      key={index}
                      icon={<Workflow size={15} />}
                      title="Run a saved operation"
                      onRemove={remove}
                    >
                      <RunOperationAction
                        databaseId={databaseId}
                        action={action}
                        onChange={(next) => patchAction(index, next)}
                      />
                    </ActionCard>
                  );
                return (
                  <ActionCard
                    key={index}
                    icon={<MessageSquare size={15} />}
                    title="Send a Discord message"
                    onRemove={remove}
                  >
                    <DiscordAction
                      action={action}
                      variables={variables}
                      workspaceWebhook={workspaceWebhook}
                      onChange={(next) => patchAction(index, next)}
                    />
                  </ActionCard>
                );
              })}
              {draft.actions.length < 10 ? (
                <Menu>
                  <MenuTrigger asChild>
                    <button type="button" className={addRowClass}>
                      <Plus size={14} /> Add action
                    </button>
                  </MenuTrigger>
                  <MenuContent className="w-[260px]">
                    <MenuItem
                      icon={<SlidersHorizontal size={15} />}
                      onSelect={() =>
                        setDraft((d) => ({
                          ...d,
                          actions: [...d.actions, newAction("set_properties", properties)],
                        }))
                      }
                    >
                      Set properties
                    </MenuItem>
                    <MenuItem
                      icon={<Database size={15} />}
                      onSelect={() =>
                        setDraft((d) => ({
                          ...d,
                          actions: [...d.actions, newAction("add_page", properties)],
                        }))
                      }
                    >
                      Add a page to a database
                    </MenuItem>
                    <MenuItem
                      icon={<Bell size={15} />}
                      onSelect={() =>
                        setDraft((d) => ({
                          ...d,
                          actions: [...d.actions, newAction("notify", properties)],
                        }))
                      }
                    >
                      Send a notification
                    </MenuItem>
                    <MenuItem
                      icon={<MessageSquare size={15} />}
                      onSelect={() =>
                        setDraft((d) => ({
                          ...d,
                          actions: [...d.actions, newAction("discord", properties)],
                        }))
                      }
                    >
                      Send a Discord message
                    </MenuItem>
                    <MenuItem
                      icon={<Workflow size={15} />}
                      onSelect={() =>
                        setDraft((d) => ({
                          ...d,
                          actions: [...d.actions, newAction("run_operation", properties)],
                        }))
                      }
                    >
                      Run a saved operation
                    </MenuItem>
                  </MenuContent>
                </Menu>
              ) : null}
            </Section>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            {automationId ? "Save changes" : "Create automation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
