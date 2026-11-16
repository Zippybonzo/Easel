"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { useWorkspace } from "@/ui/app/providers";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { EmptyState } from "@/ui/empty-state";
import { ArrowDown, ArrowUp, ChevronLeft } from "@/ui/icons";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { RevealOnReady } from "@/ui/reveal";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type AutomationDTO,
  type AutomationInput,
  type ConditionGroup,
  type RunDTO,
  STEP_LABELS,
  type Schedule,
  type Step,
  TRIGGER_LABELS,
  type Trigger,
  type ValueCondition,
} from "../../automations";
import type { BaseCursor, Room } from "../../collab";
import type { FormDTO } from "../../forms";
import { describeSchedule } from "../../schedule";
import { CONDITION_OPERATORS } from "../../template";
import type { FilterGroup } from "../../types";
import { baseDelete, basePatch, basePost } from "../api";
import { useBase } from "../context";
import { FilterEditor } from "../filter-editor";
import { UserPicker } from "../pickers";
import {
  AlertCircle,
  Braces,
  CheckCircle2,
  Clock,
  Copy,
  GitBranch,
  History,
  Plus,
  RefreshCw,
  Repeat2,
  Trash2,
  Workflow,
  X,
  Zap,
} from "./icons";
import { STARTERS } from "./templates";
import { type Token, tokensFor } from "./tokens";

const label = "mb-1 block text-[12px] font-medium text-[var(--text-secondary)]";
const selectBox = "h-8 w-full shadow-[inset_0_0_0_1px_var(--border)]";
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

let stepCounter = 0;
const newStepId = (type: string) =>
  `${type.split("_")[0]}${Date.now().toString(36).slice(-4)}${stepCounter++}`
    .toLowerCase()
    .slice(0, 24);

function blankStep(type: Step["type"], tableId: string): Step {
  const id = newStepId(type);
  switch (type) {
    case "create_record":
      return { id, type, tableId, values: {} };
    case "update_record":
      return { id, type, tableId, recordId: "{{trigger.record.id}}", values: {} };
    case "delete_record":
      return { id, type, tableId, recordId: "{{trigger.record.id}}" };
    case "find_records":
      return { id, type, tableId, filter: null, limit: 20 };
    case "discord":
      return { id, type, target: "workspace", message: "" };
    case "notify":
      return { id, type, userIds: [], message: "" };
    case "http":
      return { id, type, method: "POST", url: "https://", headers: [], body: "" };
    case "branch":
      return {
        id,
        type,
        branches: [
          {
            condition: { op: "and", conditions: [{ left: "", operator: "is", right: "" }] },
            steps: [],
          },
        ],
        otherwise: [],
      };
    case "repeat":
      return { id, type, items: "", steps: [] };
    case "delay":
      return { id, type, seconds: 3600 };
    case "set_vars":
      return { id, type, vars: [{ name: "total", expression: "" }] };
  }
}

/** A text input with a picker that inserts `{{tokens}}` at the cursor. */
function TemplateInput({
  value,
  onChange,
  tokens,
  multiline,
  placeholder,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  tokens: Token[];
  multiline?: boolean;
  placeholder?: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const insert = (path: string) => {
    const el = ref.current;
    const token = `{{${path}}}`;
    if (!el) return onChange(value + token);
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    onChange(value.slice(0, start) + token + value.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const groups = [...new Set(tokens.map((t) => t.group))];
  return (
    <div className="relative">
      {multiline ? (
        <Textarea
          ref={ref}
          rows={3}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="pr-9 font-mono text-[12.5px]"
        />
      ) : (
        <Input
          ref={ref}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="pr-9 font-mono text-[12.5px]"
        />
      )}
      {!disabled ? (
        <Popover>
          <Tooltip label="Insert a value">
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Insert a value"
                className="easel-hover absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--accent)]"
              >
                <Braces size={14} aria-hidden />
              </button>
            </PopoverTrigger>
          </Tooltip>
          <PopoverContent align="end" className="w-[280px] p-1">
            <div className="easel-scroll max-h-[320px] overflow-y-auto">
              {groups.map((g) => (
                <div key={g}>
                  <div className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]">
                    {g}
                  </div>
                  {tokens
                    .filter((t) => t.group === g)
                    .map((t) => (
                      <button
                        key={t.path}
                        type="button"
                        onClick={() => insert(t.path)}
                        className="easel-hover flex min-h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
                      >
                        <span className="min-w-0 truncate">{t.label}</span>
                        <code className="ml-auto max-w-[110px] shrink-0 truncate text-[11px] text-[var(--text-tertiary)]">
                          {t.path}
                        </code>
                      </button>
                    ))}
                </div>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}

function ConditionEditor({
  group,
  onChange,
  tokens,
}: { group: ConditionGroup; onChange: (g: ConditionGroup) => void; tokens: Token[] }) {
  const set = (i: number, c: ValueCondition) =>
    onChange({ ...group, conditions: group.conditions.map((x, j) => (j === i ? c : x)) });
  return (
    <div className="flex flex-col gap-1.5">
      {group.conditions.map((raw, i) => {
        const c = raw as ValueCondition;
        const op = CONDITION_OPERATORS.find((o) => o.id === c.operator);
        return (
          <div key={i} className="grid grid-cols-[52px_1fr_120px_1fr_28px] items-center gap-1.5">
            {i === 0 ? (
              <span className="text-[13px] text-[var(--text-secondary)]">If</span>
            ) : (
              <Select
                value={group.op}
                onValueChange={(v) => onChange({ ...group, op: v as "and" | "or" })}
                options={[
                  { value: "and", label: "and" },
                  { value: "or", label: "or" },
                ]}
                className="h-8 shadow-[inset_0_0_0_1px_var(--border)]"
              />
            )}
            <TemplateInput
              value={c.left}
              onChange={(left) => set(i, { ...c, left })}
              tokens={tokens}
              placeholder="{{trigger.record.Status}}"
            />
            <Select
              value={c.operator}
              onValueChange={(operator) => set(i, { ...c, operator })}
              options={CONDITION_OPERATORS.map((o) => ({ value: o.id, label: o.label }))}
              className={selectBox}
            />
            {op?.needsRight !== false ? (
              <TemplateInput
                value={c.right ?? ""}
                onChange={(right) => set(i, { ...c, right })}
                tokens={tokens}
                placeholder="Value"
              />
            ) : (
              <span />
            )}
            <Tooltip label="Remove condition">
              <Button
                size="iconSm"
                variant="subtle"
                aria-label="Remove condition"
                onClick={() =>
                  onChange({ ...group, conditions: group.conditions.filter((_, j) => j !== i) })
                }
              >
                <X size={14} aria-hidden />
              </Button>
            </Tooltip>
          </div>
        );
      })}
      <Button
        size="sm"
        variant="subtle"
        className="self-start"
        onClick={() =>
          onChange({
            ...group,
            conditions: [...group.conditions, { left: "", operator: "is", right: "" }],
          })
        }
      >
        <Plus size={14} aria-hidden /> Add condition
      </Button>
    </div>
  );
}

const STEP_ICON: Partial<Record<Step["type"], React.ReactNode>> = {
  branch: <GitBranch size={15} />,
  repeat: <Repeat2 size={15} />,
  delay: <Clock size={15} />,
  set_vars: <Braces size={15} />,
};

function StepList({
  steps,
  onChange,
  ctx,
  nested,
}: { steps: Step[]; onChange: (s: Step[]) => void; ctx: EditorCtx; nested?: "branch" | "repeat" }) {
  const { bundle } = useBase();
  const add = (type: Step["type"]) =>
    onChange([...steps, blankStep(type, bundle.tables[0]?.id ?? "")]);
  const types = (Object.keys(STEP_LABELS) as Step["type"][]).filter(
    (t) => !(nested && t === "delay"),
  );
  return (
    <div className="flex flex-col gap-2">
      {steps.map((s, i) => (
        <StepCard
          key={s.id}
          step={s}
          index={i}
          total={steps.length}
          ctx={ctx}
          inRepeat={nested === "repeat" || ctx.inRepeat}
          onChange={(next) => onChange(steps.map((x, j) => (j === i ? next : x)))}
          onRemove={() => onChange(steps.filter((_, j) => j !== i))}
          onMove={(d) => {
            const j = i + d;
            if (j < 0 || j >= steps.length) return;
            const list = steps.slice();
            [list[i], list[j]] = [list[j]!, list[i]!];
            onChange(list);
          }}
        />
      ))}
      <Menu modal={false}>
        <MenuTrigger asChild>
          <Button
            size="sm"
            variant="subtle"
            className="self-start data-[state=open]:bg-[var(--bg-hover)]"
          >
            <Plus size={14} aria-hidden /> Add {nested ? "step" : "action"}
          </Button>
        </MenuTrigger>
        <MenuContent className="w-[230px]">
          <MenuLabel>Records</MenuLabel>
          {types
            .filter((t) => t.endsWith("record") || t === "find_records")
            .map((t) => (
              <MenuItem key={t} onSelect={() => add(t)}>
                {STEP_LABELS[t]}
              </MenuItem>
            ))}
          <MenuSeparator />
          <MenuLabel>Messages and requests</MenuLabel>
          {(["notify", "discord", "http"] as const).map((t) => (
            <MenuItem key={t} onSelect={() => add(t)}>
              {STEP_LABELS[t]}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuLabel>Logic</MenuLabel>
          {types
            .filter((t) => ["branch", "repeat", "delay", "set_vars"].includes(t))
            .map((t) => (
              <MenuItem key={t} icon={STEP_ICON[t]} onSelect={() => add(t)}>
                {STEP_LABELS[t]}
              </MenuItem>
            ))}
        </MenuContent>
      </Menu>
    </div>
  );
}

type EditorCtx = {
  trigger: Trigger;
  allSteps: Step[];
  inRepeat: boolean;
  formTable: (id: string) => string | null;
  log: Map<string, RunDTO["log"][number]> | null;
};

function StepCard({
  step,
  index,
  total,
  ctx,
  inRepeat,
  onChange,
  onRemove,
  onMove,
}: {
  step: Step;
  index: number;
  total: number;
  ctx: EditorCtx;
  inRepeat: boolean;
  onChange: (s: Step) => void;
  onRemove: () => void;
  onMove: (d: -1 | 1) => void;
}) {
  const { bundle, fieldsOf, viewsOf } = useBase();
  const tokens = tokensFor({
    trigger: ctx.trigger,
    steps: ctx.allSteps,
    before: step.id,
    fieldsOf,
    tables: bundle.tables,
    formTable: ctx.formTable,
    inRepeat,
  });
  const tableSelect = (tableId: string, set: (id: string) => void) => (
    <label>
      <span className={label}>Table</span>
      <Select
        value={tableId}
        onValueChange={set}
        options={bundle.tables.map((t) => ({ value: t.id, label: t.name }))}
        className={selectBox}
      />
    </label>
  );
  const valuesEditor = (
    tableId: string,
    values: Record<string, string>,
    set: (v: Record<string, string>) => void,
  ) => {
    const fields = fieldsOf(tableId).filter(
      (f) =>
        ![
          "autonumber",
          "created_time",
          "modified_time",
          "created_by",
          "modified_by",
          "lookup",
          "rollup",
          "count",
          "formula",
          "button",
          "attachment",
        ].includes(f.type),
    );
    return (
      <div className="flex flex-col gap-1.5">
        <span className={label}>Set fields</span>
        {Object.entries(values).map(([fieldId, tpl]) => (
          <div key={fieldId} className="grid grid-cols-[150px_1fr_28px] items-center gap-1.5">
            <span className="truncate text-[13px]">
              {fields.find((f) => f.id === fieldId)?.name ?? (
                <span className="text-[var(--text-tertiary)]">Deleted field</span>
              )}
            </span>
            <TemplateInput
              value={tpl}
              onChange={(v) => set({ ...values, [fieldId]: v })}
              tokens={tokens}
              placeholder="Text, or {{ a value }}"
            />
            <Tooltip label="Remove field">
              <Button
                size="iconSm"
                variant="subtle"
                aria-label="Remove field"
                onClick={() => {
                  const { [fieldId]: _, ...rest } = values;
                  set(rest);
                }}
              >
                <X size={14} aria-hidden />
              </Button>
            </Tooltip>
          </div>
        ))}
        {fields.some((f) => !(f.id in values)) ? (
          <Menu modal={false}>
            <MenuTrigger asChild>
              <Button
                size="sm"
                variant="subtle"
                className="self-start data-[state=open]:bg-[var(--bg-hover)]"
              >
                <Plus size={14} aria-hidden /> Add field
              </Button>
            </MenuTrigger>
            <MenuContent>
              {fields
                .filter((f) => !(f.id in values))
                .map((f) => (
                  <MenuItem key={f.id} onSelect={() => set({ ...values, [f.id]: "" })}>
                    {f.name}
                  </MenuItem>
                ))}
            </MenuContent>
          </Menu>
        ) : null}
      </div>
    );
  };
  let body: React.ReactNode = null;
  switch (step.type) {
    case "create_record":
      body = (
        <>
          {tableSelect(step.tableId, (tableId) => onChange({ ...step, tableId, values: {} }))}
          {valuesEditor(step.tableId, step.values, (values) => onChange({ ...step, values }))}
        </>
      );
      break;
    case "update_record":
      body = (
        <>
          {tableSelect(step.tableId, (tableId) => onChange({ ...step, tableId, values: {} }))}
          <label>
            <span className={label}>Record (an id, a list of ids, or found records)</span>
            <TemplateInput
              value={step.recordId}
              onChange={(recordId) => onChange({ ...step, recordId })}
              tokens={tokens}
            />
          </label>
          {valuesEditor(step.tableId, step.values, (values) => onChange({ ...step, values }))}
        </>
      );
      break;
    case "delete_record":
      body = (
        <>
          {tableSelect(step.tableId, (tableId) => onChange({ ...step, tableId }))}
          <label>
            <span className={label}>Record</span>
            <TemplateInput
              value={step.recordId}
              onChange={(recordId) => onChange({ ...step, recordId })}
              tokens={tokens}
            />
          </label>
        </>
      );
      break;
    case "find_records":
      body = (
        <>
          {tableSelect(step.tableId, (tableId) =>
            onChange({ ...step, tableId, filter: null, viewId: null }),
          )}
          <div className="grid grid-cols-2 gap-2">
            <label>
              <span className={label}>Only records in view</span>
              <Select
                value={step.viewId ?? "none"}
                onValueChange={(v) => onChange({ ...step, viewId: v === "none" ? null : v })}
                options={[
                  { value: "none", label: "Any record" },
                  ...viewsOf(step.tableId).map((v) => ({ value: v.id, label: v.name })),
                ]}
                className={selectBox}
              />
            </label>
            <label>
              <span className={label}>At most</span>
              <Input
                type="number"
                min={1}
                max={100}
                value={step.limit}
                onChange={(e) =>
                  onChange({
                    ...step,
                    limit: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                  })
                }
              />
            </label>
          </div>
          <div>
            <span className={label}>Conditions (values may use {"{{tokens}}"})</span>
            <div className="rounded-[6px] border border-[var(--border)]">
              <FilterEditor
                fields={fieldsOf(step.tableId)}
                value={step.filter}
                onChange={(filter: FilterGroup | null) => onChange({ ...step, filter })}
                empty="Every record matches"
              />
            </div>
          </div>
        </>
      );
      break;
    case "discord":
      body = (
        <>
          <label>
            <span className={label}>Send to</span>
            <Select
              value={step.target}
              onValueChange={(v) => onChange({ ...step, target: v as "workspace" | "custom" })}
              options={[
                { value: "workspace", label: "The workspace’s Discord channel" },
                { value: "custom", label: "Another webhook URL" },
              ]}
              className={selectBox}
            />
          </label>
          {step.target === "custom" ? (
            <Input
              value={step.url ?? ""}
              placeholder="https://discord.com/api/webhooks/…"
              onChange={(e) => onChange({ ...step, url: e.target.value })}
            />
          ) : null}
          <label>
            <span className={label}>Message</span>
            <TemplateInput
              multiline
              value={step.message}
              onChange={(message) => onChange({ ...step, message })}
              tokens={tokens}
            />
          </label>
        </>
      );
      break;
    case "notify":
      body = <NotifyEditor step={step} onChange={onChange} tokens={tokens} />;
      break;
    case "http":
      body = (
        <>
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <Select
              value={step.method}
              onValueChange={(v) => onChange({ ...step, method: v as typeof step.method })}
              options={["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => ({
                value: m,
                label: m,
              }))}
              className={selectBox}
            />
            <TemplateInput
              value={step.url}
              onChange={(url) => onChange({ ...step, url })}
              tokens={tokens}
              placeholder="https://api.example.com/…"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className={label}>Headers</span>
            {step.headers.map((h, i) => (
              <div key={i} className="grid grid-cols-[150px_1fr_28px] gap-1.5">
                <Input
                  value={h.name}
                  placeholder="Name"
                  onChange={(e) =>
                    onChange({
                      ...step,
                      headers: step.headers.map((x, j) =>
                        j === i ? { ...x, name: e.target.value } : x,
                      ),
                    })
                  }
                />
                <TemplateInput
                  value={h.value}
                  onChange={(value) =>
                    onChange({
                      ...step,
                      headers: step.headers.map((x, j) => (j === i ? { ...x, value } : x)),
                    })
                  }
                  tokens={tokens}
                />
                <Tooltip label="Remove header">
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label="Remove header"
                    onClick={() =>
                      onChange({ ...step, headers: step.headers.filter((_, j) => j !== i) })
                    }
                  >
                    <X size={14} aria-hidden />
                  </Button>
                </Tooltip>
              </div>
            ))}
            <Button
              size="sm"
              variant="subtle"
              className="self-start"
              onClick={() =>
                onChange({ ...step, headers: [...step.headers, { name: "", value: "" }] })
              }
            >
              <Plus size={14} aria-hidden /> Add header
            </Button>
          </div>
          {step.method !== "GET" ? (
            <label>
              <span className={label}>Body</span>
              <TemplateInput
                multiline
                value={step.body ?? ""}
                onChange={(b) => onChange({ ...step, body: b })}
                tokens={tokens}
                placeholder='{"name": "{{trigger.record.Name}}"}'
              />
            </label>
          ) : null}
          <p className="text-[12px] text-[var(--text-tertiary)]">
            Public addresses only. Requests time out after 10 seconds; responses over 256 KB are cut
            off.
          </p>
        </>
      );
      break;
    case "branch":
      body = (
        <div className="flex flex-col gap-3">
          {step.branches.map((b, bi) => (
            <div key={bi} className="rounded-[6px] border border-[var(--border)] p-2.5">
              <div className="mb-2 flex h-6 items-center">
                <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                  {bi === 0 ? "If" : "Otherwise, if"}
                </span>
                {step.branches.length > 1 ? (
                  <Tooltip label="Remove branch">
                    <Button
                      size="iconSm"
                      variant="subtle"
                      className="ml-auto"
                      aria-label="Remove branch"
                      onClick={() =>
                        onChange({ ...step, branches: step.branches.filter((_, j) => j !== bi) })
                      }
                    >
                      <X size={14} aria-hidden />
                    </Button>
                  </Tooltip>
                ) : null}
              </div>
              <ConditionEditor
                group={b.condition}
                tokens={tokens}
                onChange={(condition) =>
                  onChange({
                    ...step,
                    branches: step.branches.map((x, j) => (j === bi ? { ...x, condition } : x)),
                  })
                }
              />
              <div className="mt-2 border-l-2 border-[var(--border)] pl-3">
                <StepList
                  nested="branch"
                  steps={b.steps}
                  ctx={ctx}
                  onChange={(steps) =>
                    onChange({
                      ...step,
                      branches: step.branches.map((x, j) => (j === bi ? { ...x, steps } : x)),
                    })
                  }
                />
              </div>
            </div>
          ))}
          {step.branches.length < 5 ? (
            <Button
              size="sm"
              variant="subtle"
              className="self-start"
              onClick={() =>
                onChange({
                  ...step,
                  branches: [
                    ...step.branches,
                    {
                      condition: {
                        op: "and",
                        conditions: [{ left: "", operator: "is", right: "" }],
                      },
                      steps: [],
                    },
                  ],
                })
              }
            >
              <Plus size={14} aria-hidden /> Otherwise if
            </Button>
          ) : null}
          <div className="rounded-[6px] border border-dashed border-[var(--border)] p-2.5">
            <span className="mb-2 block text-[12px] font-medium text-[var(--text-secondary)]">
              Otherwise
            </span>
            <StepList
              nested="branch"
              steps={step.otherwise}
              ctx={ctx}
              onChange={(otherwise) => onChange({ ...step, otherwise })}
            />
          </div>
        </div>
      );
      break;
    case "repeat":
      body = (
        <>
          <label>
            <span className={label}>For each item in</span>
            <TemplateInput
              value={step.items}
              onChange={(items) => onChange({ ...step, items })}
              tokens={tokens}
              placeholder="{{steps.find.records}}"
            />
          </label>
          <p className="text-[12px] text-[var(--text-tertiary)]">
            Up to 100 items. Inside, use {"{{item}}"} and {"{{index}}"}.
          </p>
          <div className="border-l-2 border-[var(--border)] pl-3">
            <StepList
              nested="repeat"
              steps={step.steps}
              ctx={{ ...ctx, inRepeat: true }}
              onChange={(steps) => onChange({ ...step, steps })}
            />
          </div>
        </>
      );
      break;
    case "delay": {
      const unit = step.seconds % 3600 === 0 ? 3600 : 60;
      body = (
        <div className="flex items-center gap-2 text-[14px]">
          Wait
          <Input
            type="number"
            min={1}
            value={step.seconds / unit}
            onChange={(e) =>
              onChange({
                ...step,
                seconds: Math.max(
                  60,
                  Math.min(43_200, Math.round(Number(e.target.value) || 1) * unit),
                ),
              })
            }
            className="w-[80px]"
          />
          <Select
            value={String(unit)}
            onValueChange={(u) =>
              onChange({
                ...step,
                seconds: Math.max(60, Math.min(43_200, (step.seconds / unit) * Number(u))),
              })
            }
            options={[
              { value: "60", label: "minutes" },
              { value: "3600", label: "hours" },
            ]}
            className="h-8 w-[110px] shadow-[inset_0_0_0_1px_var(--border)]"
          />
          <span className="text-[12px] text-[var(--text-tertiary)]">up to 12 hours</span>
        </div>
      );
      break;
    }
    case "set_vars":
      body = (
        <div className="flex flex-col gap-1.5">
          {step.vars.map((v, i) => (
            <div key={i} className="grid grid-cols-[130px_1fr_28px] gap-1.5">
              <Input
                value={v.name}
                onChange={(e) =>
                  onChange({
                    ...step,
                    vars: step.vars.map((x, j) =>
                      j === i ? { ...x, name: e.target.value.replace(/[^A-Za-z0-9_]/g, "") } : x,
                    ),
                  })
                }
                placeholder="name"
                className="font-mono text-[12.5px]"
              />
              <TemplateInput
                value={v.expression}
                onChange={(expression) =>
                  onChange({
                    ...step,
                    vars: step.vars.map((x, j) => (j === i ? { ...x, expression } : x)),
                  })
                }
                tokens={tokens}
                placeholder="{{trigger.record.Price}} * 1.2"
              />
              <Tooltip label="Remove variable">
                <Button
                  size="iconSm"
                  variant="subtle"
                  aria-label="Remove variable"
                  onClick={() => onChange({ ...step, vars: step.vars.filter((_, j) => j !== i) })}
                >
                  <X size={14} aria-hidden />
                </Button>
              </Tooltip>
            </div>
          ))}
          <Button
            size="sm"
            variant="subtle"
            className="self-start"
            onClick={() =>
              onChange({
                ...step,
                vars: [...step.vars, { name: `var${step.vars.length + 1}`, expression: "" }],
              })
            }
          >
            <Plus size={14} aria-hidden /> Add variable
          </Button>
          <p className="text-[12px] text-[var(--text-tertiary)]">
            Expressions use Easel’s formula language, e.g. {"round({{vars.total}} / 3, 2)"}. Use
            them later as {"{{vars.name}}"}.
          </p>
        </div>
      );
      break;
  }
  const result = ctx.log?.get(step.id);
  return (
    <section
      className={cn(
        "rounded-[8px] border bg-[var(--bg-primary)]",
        result?.status === "error" ? "border-[var(--danger)]" : "border-[var(--border)]",
      )}
    >
      <header className="flex h-10 items-center gap-2 border-b border-[var(--border)] px-3">
        <span className="flex h-5 min-w-5 items-center justify-center rounded-[4px] bg-[var(--bg-hover)] px-1 text-[11px] tabular-nums text-[var(--text-secondary)]">
          {index + 1}
        </span>
        <span className="min-w-0 truncate text-[14px] font-medium">{STEP_LABELS[step.type]}</span>
        <code className="shrink-0 text-[11px] text-[var(--text-tertiary)]">{step.id}</code>
        {result ? (
          <span
            className={cn(
              "flex shrink-0 items-center gap-1 text-[12px] tabular-nums",
              result.status === "ok"
                ? "text-[var(--color-text-green)]"
                : result.status === "error"
                  ? "text-[var(--danger-text)]"
                  : "text-[var(--text-tertiary)]",
            )}
          >
            {result.status === "ok" ? (
              <CheckCircle2 size={14} aria-label="Succeeded" />
            ) : result.status === "error" ? (
              <AlertCircle size={14} aria-label="Failed" />
            ) : (
              <Clock size={14} aria-label="Skipped" />
            )}
            {result.ms} ms
          </span>
        ) : null}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <Tooltip label="Move up">
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Move up"
              disabled={index === 0}
              onClick={() => onMove(-1)}
            >
              <ArrowUp size={14} aria-hidden />
            </Button>
          </Tooltip>
          <Tooltip label="Move down">
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Move down"
              disabled={index === total - 1}
              onClick={() => onMove(1)}
            >
              <ArrowDown size={14} aria-hidden />
            </Button>
          </Tooltip>
          <Tooltip label="Remove step">
            <Button size="iconSm" variant="subtle" aria-label="Remove step" onClick={onRemove}>
              <Trash2 size={14} aria-hidden />
            </Button>
          </Tooltip>
        </div>
      </header>
      <div className="flex flex-col gap-3 p-3">{body}</div>
      {result ? <StepResult entry={result} /> : null}
    </section>
  );
}

function NotifyEditor({
  step,
  onChange,
  tokens,
}: { step: Extract<Step, { type: "notify" }>; onChange: (s: Step) => void; tokens: Token[] }) {
  const { memberById } = useBase();
  return (
    <>
      <div>
        <span className={label}>People</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {step.userIds.map((id) => (
            <span
              key={id}
              className="flex items-center gap-1 rounded-[4px] bg-[var(--bg-hover)] py-0.5 pl-0.5 pr-2 text-[13px]"
            >
              <Avatar
                name={memberById.get(id)?.name ?? "?"}
                src={memberById.get(id)?.avatarUrl}
                userId={id}
                size={18}
              />
              {memberById.get(id)?.name ?? "Unknown"}
            </span>
          ))}
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="subtle" className="data-[state=open]:bg-[var(--bg-hover)]">
                <Plus size={14} aria-hidden /> Choose people
              </Button>
            </PopoverTrigger>
            <PopoverContent className="p-0">
              <UserPicker
                value={step.userIds}
                multiple
                onChange={(userIds) => onChange({ ...step, userIds })}
              />
            </PopoverContent>
          </Popover>
        </div>
      </div>
      <label>
        <span className={label}>Also notify (a person field, or names)</span>
        <TemplateInput
          value={step.recipients ?? ""}
          onChange={(recipients) => onChange({ ...step, recipients })}
          tokens={tokens}
          placeholder="{{trigger.record.Owner}}"
        />
      </label>
      <label>
        <span className={label}>Message</span>
        <TemplateInput
          multiline
          value={step.message}
          onChange={(message) => onChange({ ...step, message })}
          tokens={tokens}
        />
      </label>
    </>
  );
}

function StepResult({ entry }: { entry: RunDTO["log"][number] }) {
  return (
    <details className="border-t border-[var(--border)] px-3 py-2 text-[12px]">
      <summary
        className={cn(
          "cursor-pointer select-none [overflow-wrap:anywhere]",
          entry.status === "error"
            ? "text-[var(--danger-text)]"
            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
        )}
      >
        {entry.status === "error" ? entry.error : "Input and output"}
      </summary>
      <div className="mt-2 grid gap-2 md:grid-cols-2">
        <pre className="easel-scroll max-h-[220px] overflow-auto rounded-[6px] bg-[var(--bg-hover)] p-2 font-mono text-[11.5px]">
          {JSON.stringify(entry.input ?? null, null, 2)}
        </pre>
        <pre className="easel-scroll max-h-[220px] overflow-auto rounded-[6px] bg-[var(--bg-hover)] p-2 font-mono text-[11.5px]">
          {JSON.stringify(entry.output ?? null, null, 2)}
        </pre>
      </div>
    </details>
  );
}

function TriggerEditor({
  trigger,
  onChange,
  forms,
  webhookUrl,
  onRegenerateWebhook,
}: {
  trigger: Trigger;
  onChange: (t: Trigger) => void;
  forms: FormDTO[];
  onRegenerateWebhook?: () => void;
  webhookUrl: string | null;
}) {
  const { bundle, fieldsOf, viewsOf } = useBase();
  const { toast } = useToast();
  const tableId = "tableId" in trigger ? trigger.tableId : (bundle.tables[0]?.id ?? "");
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const switchType = (type: Trigger["type"]) => {
    const t0 = bundle.tables[0]?.id ?? "";
    const tid = "tableId" in trigger ? trigger.tableId : t0;
    const next: Record<Trigger["type"], Trigger> = {
      record_created: { type: "record_created", tableId: tid },
      record_updated: { type: "record_updated", tableId: tid },
      record_matches: {
        type: "record_matches",
        tableId: tid,
        filter: { op: "and", conditions: [] },
      },
      record_enters_view: {
        type: "record_enters_view",
        tableId: tid,
        viewId: viewsOf(tid)[0]?.id ?? "",
      },
      form_submitted: { type: "form_submitted", formId: forms[0]?.id ?? "" },
      schedule: { type: "schedule", schedule: { kind: "daily", hour: 9, tz } },
      webhook: { type: "webhook" },
      button: { type: "button", tableId: tid },
    };
    onChange(next[type]);
  };
  const setSchedule = (s: Schedule) =>
    trigger.type === "schedule" && onChange({ ...trigger, schedule: s });
  return (
    <section className="rounded-[8px] border border-[var(--accent)]/40 bg-[var(--accent-bg)] p-3">
      <div className="mb-2 flex items-center gap-2 text-[13px] font-medium text-[var(--accent-text)]">
        <Zap size={14} aria-hidden /> Trigger
      </div>
      <div className="flex flex-col gap-3">
        <Select
          value={trigger.type}
          onValueChange={(v) => switchType(v as Trigger["type"])}
          options={(Object.keys(TRIGGER_LABELS) as Trigger["type"][]).map((t) => ({
            value: t,
            label: TRIGGER_LABELS[t],
          }))}
          className={`${selectBox} bg-[var(--bg-primary)]`}
        />
        {"tableId" in trigger ? (
          <Select
            value={tableId}
            onValueChange={(v) =>
              onChange({
                ...(trigger as object),
                tableId: v,
                ...(trigger.type === "record_enters_view"
                  ? { viewId: viewsOf(v)[0]?.id ?? "" }
                  : {}),
                ...(trigger.type === "record_matches"
                  ? { filter: { op: "and", conditions: [] } }
                  : {}),
                ...(trigger.type === "record_updated" ? { fieldIds: undefined } : {}),
              } as Trigger)
            }
            options={bundle.tables.map((t) => ({ value: t.id, label: t.name }))}
            className={`${selectBox} bg-[var(--bg-primary)]`}
          />
        ) : null}
        {trigger.type === "record_updated" ? (
          <div>
            <span className={label}>Only when these fields change (none = any field)</span>
            <div className="flex flex-wrap gap-1">
              {fieldsOf(trigger.tableId).map((f) => {
                const on = trigger.fieldIds?.includes(f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={!!on}
                    onClick={() =>
                      onChange({
                        ...trigger,
                        fieldIds: on
                          ? trigger.fieldIds!.filter((x) => x !== f.id)
                          : [...(trigger.fieldIds ?? []), f.id],
                      })
                    }
                    className={cn(
                      "easel-hover block h-5 max-w-[200px] truncate rounded-[4px] px-2 text-[12px] leading-5",
                      on
                        ? "bg-[var(--accent-fill)] text-white hover:bg-[var(--accent-fill-hover)]"
                        : "bg-[var(--bg-primary)] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
                    )}
                  >
                    {f.name}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        {trigger.type === "record_matches" ? (
          <div className="rounded-[6px] bg-[var(--bg-primary)]">
            <FilterEditor
              fields={fieldsOf(trigger.tableId)}
              value={trigger.filter.conditions.length ? trigger.filter : null}
              empty="Runs when a record starts matching these conditions"
              onChange={(f) => onChange({ ...trigger, filter: f ?? { op: "and", conditions: [] } })}
            />
          </div>
        ) : null}
        {trigger.type === "record_enters_view" ? (
          <Select
            value={trigger.viewId}
            onValueChange={(viewId) => onChange({ ...trigger, viewId })}
            options={viewsOf(trigger.tableId).map((v) => ({ value: v.id, label: v.name }))}
            className={`${selectBox} bg-[var(--bg-primary)]`}
          />
        ) : null}
        {trigger.type === "form_submitted" ? (
          forms.length ? (
            <Select
              value={trigger.formId}
              onValueChange={(formId) => onChange({ ...trigger, formId })}
              options={forms.map((f) => ({ value: f.id, label: f.name }))}
              className={`${selectBox} bg-[var(--bg-primary)]`}
            />
          ) : (
            <p className="text-[13px] text-[var(--text-secondary)]">
              Create a form in the Forms tab first.
            </p>
          )
        ) : null}
        {trigger.type === "schedule" ? (
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <Select
              value={trigger.schedule.kind}
              onValueChange={(k) =>
                setSchedule(
                  k === "interval"
                    ? { kind: "interval", hours: 1 }
                    : k === "daily"
                      ? { kind: "daily", hour: 9, tz }
                      : k === "weekly"
                        ? { kind: "weekly", weekdays: [1], hour: 9, tz }
                        : { kind: "cron", expr: "0 9 * * 1-5", tz },
                )
              }
              options={[
                { value: "interval", label: "Every few hours" },
                { value: "daily", label: "Every day" },
                { value: "weekly", label: "Every week" },
                { value: "cron", label: "Custom (cron)" },
              ]}
              className="h-8 w-[160px] bg-[var(--bg-primary)] shadow-[inset_0_0_0_1px_var(--border)]"
            />
            {trigger.schedule.kind === "interval" ? (
              <label className="flex items-center gap-1">
                every{" "}
                <Input
                  type="number"
                  min={1}
                  value={trigger.schedule.hours}
                  onChange={(e) =>
                    setSchedule({
                      kind: "interval",
                      hours: Math.max(1, Number(e.target.value) || 1),
                    })
                  }
                  className="h-8 w-[70px]"
                />{" "}
                hours
              </label>
            ) : null}
            {trigger.schedule.kind === "weekly" ? (
              <div className="flex gap-0.5">
                {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => {
                  const s = trigger.schedule as Extract<Schedule, { kind: "weekly" }>;
                  const on = s.weekdays.includes(i);
                  return (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={on}
                      aria-label={WEEKDAY_NAMES[i]}
                      onClick={() =>
                        setSchedule({
                          ...s,
                          weekdays: on
                            ? s.weekdays.filter((x) => x !== i).length
                              ? s.weekdays.filter((x) => x !== i)
                              : s.weekdays
                            : [...s.weekdays, i],
                        })
                      }
                      className={cn(
                        "easel-hover h-7 w-7 rounded-full text-[12px] font-medium",
                        on
                          ? "bg-[var(--accent-fill)] text-white hover:bg-[var(--accent-fill-hover)]"
                          : "bg-[var(--bg-primary)] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
                      )}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {trigger.schedule.kind === "daily" || trigger.schedule.kind === "weekly" ? (
              <label className="flex items-center gap-1">
                at
                <Select
                  value={String(trigger.schedule.hour)}
                  onValueChange={(h) =>
                    setSchedule({
                      ...(trigger.schedule as Extract<Schedule, { kind: "daily" }>),
                      hour: Number(h),
                    })
                  }
                  options={Array.from({ length: 24 }, (_, h) => ({
                    value: String(h),
                    label: `${String(h).padStart(2, "0")}:00`,
                  }))}
                  className="h-8 w-[90px] bg-[var(--bg-primary)] shadow-[inset_0_0_0_1px_var(--border)]"
                />
              </label>
            ) : null}
            {trigger.schedule.kind === "cron" ? (
              <Input
                value={trigger.schedule.expr}
                onChange={(e) =>
                  setSchedule({
                    ...(trigger.schedule as Extract<Schedule, { kind: "cron" }>),
                    expr: e.target.value,
                  })
                }
                aria-label="Cron expression"
                className="h-8 w-[160px] font-mono"
              />
            ) : null}
            <p className="w-full text-[12px] text-[var(--text-tertiary)]">
              {describeSchedule(trigger.schedule)}. Scheduled runs start within the hour they are
              due.
            </p>
          </div>
        ) : null}
        {trigger.type === "webhook" ? (
          webhookUrl ? (
            <div className="flex items-center gap-1">
              <Input
                readOnly
                value={webhookUrl}
                aria-label="Webhook URL"
                className="h-8 min-w-0 bg-[var(--bg-primary)] font-mono text-[12px]"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Tooltip label="Copy webhook URL">
                <Button
                  size="icon"
                  variant="subtle"
                  aria-label="Copy webhook URL"
                  onClick={() =>
                    navigator.clipboard.writeText(webhookUrl).then(
                      () => toast("Webhook URL copied"),
                      () =>
                        toast("Couldn’t copy the URL. Select it and copy it instead.", {
                          tone: "error",
                        }),
                    )
                  }
                >
                  <Copy size={14} aria-hidden />
                </Button>
              </Tooltip>
              {onRegenerateWebhook ? (
                <Tooltip
                  label="Regenerate webhook URL"
                  description="The current URL stops working."
                >
                  <Button
                    size="icon"
                    variant="subtle"
                    aria-label="Regenerate webhook URL"
                    onClick={onRegenerateWebhook}
                  >
                    <RefreshCw size={14} aria-hidden />
                  </Button>
                </Tooltip>
              ) : null}
            </div>
          ) : (
            <p className="text-[13px] text-[var(--text-secondary)]">
              Save to get this automation’s private webhook URL. POST JSON to it; the body is
              available as {"{{trigger.body}}"}.
            </p>
          )
        ) : null}
        {trigger.type === "button" ? (
          <p className="text-[13px] text-[var(--text-secondary)]">
            Add a Button field to the table and point it at this automation.
          </p>
        ) : null}
      </div>
    </section>
  );
}

export function AutomationsTab({
  selected,
  onSelect,
  room,
}: { selected: string | null; onSelect: (id: string | null) => void; room: Room<BaseCursor> }) {
  const { baseId, canManage, bundle, fieldsOf, dataVersion } = useBase();
  const { user } = useWorkspace();
  const { toast } = useToast();
  const [list, setList] = useState<AutomationDTO[] | null>(null);
  const [forms, setForms] = useState<FormDTO[]>([]);
  const load = () =>
    apiGet<{ automations: AutomationDTO[] }>(`/api/bases/${baseId}/automations`)
      .then((r) => setList(r.automations))
      .catch(() => setList([]));
  useEffect(() => {
    void load();
    apiGet<{ forms: FormDTO[] }>(`/api/bases/${baseId}/forms`)
      .then((r) => setForms(r.forms))
      .catch(() => {});
  }, [baseId, dataVersion]);
  useEffect(() => room.onData((d) => d.kind === "schema" && void load()), [room]);
  const current = list?.find((a) => a.id === selected) ?? (!selected ? list?.[0] : undefined);
  const listOnPhone = !selected && !!list?.length;
  const create = async (input: AutomationInput) => {
    try {
      const res = await basePost<{ automation: AutomationDTO }>(
        `/api/bases/${baseId}/automations`,
        input,
      );
      setList((l) => [...(l ?? []), res.automation]);
      onSelect(res.automation.id);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const firstTable = bundle.tables[0];
  return (
    <div className="flex min-h-0 flex-1">
      <nav
        // On a phone the list and the open item take turns: the list until something is
        // chosen, then the item with a way back.
        className={cn(
          "flex w-full shrink-0 flex-col border-[var(--border)] bg-[var(--bg-sidebar)] md:w-[240px] md:border-r",
          !listOnPhone && "max-md:hidden",
        )}
        aria-label="Automations"
      >
        <div className="flex h-11 shrink-0 items-center justify-between pl-4 pr-2">
          <span className="text-[12px] font-medium text-[var(--text-tertiary)]">Automations</span>
          {canManage && firstTable ? (
            <Menu modal={false}>
              <Tooltip label="New automation">
                <MenuTrigger asChild>
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label="New automation"
                    className="data-[state=open]:bg-[var(--bg-hover)]"
                  >
                    <Plus size={14} aria-hidden />
                  </Button>
                </MenuTrigger>
              </Tooltip>
              <MenuContent className="w-[300px]">
                <MenuItem
                  icon={<Plus size={15} />}
                  onSelect={() =>
                    void create({
                      name: "Untitled automation",
                      trigger: { type: "record_created", tableId: firstTable.id },
                      steps: [],
                    })
                  }
                >
                  Start from scratch
                </MenuItem>
                <MenuSeparator />
                <MenuLabel>Starters for {firstTable.name}</MenuLabel>
                {STARTERS.map((s) => (
                  <MenuItem
                    key={s.id}
                    description={s.description}
                    onSelect={() =>
                      void create(
                        s.build({
                          table: firstTable,
                          fields: fieldsOf(firstTable.id),
                          userId: user.id,
                        }),
                      )
                    }
                  >
                    {s.name}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          ) : null}
        </div>
        <div className="easel-scroll flex-1 overflow-y-auto px-2">
          {list === null
            ? [0, 1, 2].map((i) => <Skeleton key={i} className="mb-2 h-[44px] w-full" radius={8} />)
            : list.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onSelect(a.id)}
                  aria-current={current?.id === a.id ? "true" : undefined}
                  className={cn(
                    "easel-hover mb-0.5 flex w-full min-w-0 flex-col gap-0.5 rounded-[6px] px-2 py-1.5 text-left",
                    current?.id === a.id ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]",
                  )}
                >
                  <span className="flex w-full min-w-0 items-center gap-2 text-[14px]">
                    <span
                      aria-hidden
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        a.enabled
                          ? a.failureStreak
                            ? "bg-[var(--color-text-orange)]"
                            : "bg-[var(--color-text-green)]"
                          : "bg-[var(--text-quaternary)]",
                      )}
                    />
                    <span className="min-w-0 truncate">{a.name}</span>
                    <span className="sr-only">
                      {a.enabled ? (a.failureStreak ? ", failing" : ", on") : ", off"}
                    </span>
                  </span>
                  <span className="truncate pl-4 text-[12px] text-[var(--text-tertiary)]">
                    {TRIGGER_LABELS[a.trigger.type]}
                  </span>
                </button>
              ))}
        </div>
      </nav>
      <div
        className={cn(
          "easel-scroll min-w-0 flex-1 overflow-y-auto",
          listOnPhone && "max-md:hidden",
        )}
      >
        {selected ? (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="easel-hover flex h-10 w-full shrink-0 items-center gap-1 border-b border-[var(--border)] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] md:hidden"
          >
            <ChevronLeft size={16} aria-hidden /> Automations
          </button>
        ) : null}
        <RevealOnReady
          ready={list !== null}
          skeleton={
            <div className="mx-auto max-w-[760px] p-8">
              <Skeleton className="mb-4 h-8 w-1/2" />
              <Skeleton className="mb-3 h-[120px] w-full" radius={8} />
              <Skeleton className="h-[160px] w-full" radius={8} />
            </div>
          }
        >
          {current ? (
            <AutomationEditor
              key={current.id}
              automation={current}
              forms={forms}
              onSaved={(a) => setList((l) => (l ?? []).map((x) => (x.id === a.id ? a : x)))}
              onDeleted={() => {
                setList((l) => (l ?? []).filter((x) => x.id !== current.id));
                onSelect(null);
              }}
            />
          ) : list ? (
            <EmptyState
              icon={<Workflow size={16} />}
              title={list.length ? "Choose an automation" : "No automations yet"}
              description="Automations run steps for you when records change, forms are submitted, on a schedule, or when a webhook arrives."
              action={
                canManage && firstTable && !list.length ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      void create({
                        name: "Untitled automation",
                        trigger: { type: "record_created", tableId: firstTable.id },
                        steps: [],
                      })
                    }
                  >
                    <Plus size={14} aria-hidden /> New automation
                  </Button>
                ) : null
              }
            />
          ) : (
            <div className="h-[400px]" />
          )}
        </RevealOnReady>
      </div>
    </div>
  );
}

function AutomationEditor({
  automation,
  forms,
  onSaved,
  onDeleted,
}: {
  automation: AutomationDTO;
  forms: FormDTO[];
  onSaved: (a: AutomationDTO) => void;
  onDeleted: () => void;
}) {
  const { baseId, canManage, table } = useBase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [draft, setDraft] = useState<AutomationInput>({
    name: automation.name,
    enabled: automation.enabled,
    trigger: automation.trigger,
    steps: automation.steps,
  });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testRecord, setTestRecord] = useState("");
  const [lastRun, setLastRun] = useState<RunDTO | null>(null);
  const [runs, setRuns] = useState<RunDTO[] | null>(null);
  const [showRuns, setShowRuns] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dirty =
    JSON.stringify(draft) !==
    JSON.stringify({
      name: automation.name,
      enabled: automation.enabled,
      trigger: automation.trigger,
      steps: automation.steps,
    });
  const formTable = (id: string) => forms.find((f) => f.id === id)?.tableId ?? null;
  const log = useMemo(
    () => (lastRun ? new Map(lastRun.log.map((l) => [l.stepId, l])) : null),
    [lastRun],
  );
  const ctx: EditorCtx = {
    trigger: draft.trigger,
    allSteps: draft.steps,
    inRepeat: false,
    formTable,
    log,
  };

  const save = async (patch?: Partial<AutomationInput>) => {
    setSaving(true);
    try {
      const body = { ...draft, ...patch };
      const res = await basePatch<{ automation: AutomationDTO }>(
        `/api/bases/${baseId}/automations/${automation.id}`,
        body,
      );
      setDraft({
        name: res.automation.name,
        enabled: res.automation.enabled,
        trigger: res.automation.trigger,
        steps: res.automation.steps,
      });
      onSaved(res.automation);
      return true;
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
      return false;
    } finally {
      setSaving(false);
    }
  };
  const test = async () => {
    if (dirty && !(await save())) return;
    setTesting(true);
    try {
      const res = await basePost<{ run: RunDTO }>(
        `/api/bases/${baseId}/automations/${automation.id}/test`,
        testRecord ? { recordId: Number(testRecord) } : {},
      );
      setLastRun(res.run);
      toast(
        res.run.status === "ok"
          ? "Test run finished"
          : `Test run failed: ${res.run.error ?? "see the steps"}`,
        { tone: res.run.status === "ok" ? "success" : "error" },
      );
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setTesting(false);
    }
  };
  const loadRuns = () =>
    apiGet<{ runs: RunDTO[] }>(`/api/bases/${baseId}/automations/${automation.id}/runs`)
      .then((r) => setRuns(r.runs))
      .catch(() => setRuns([]));
  const triggerTable = "tableId" in draft.trigger ? table(draft.trigger.tableId) : null;
  const remove = async () => {
    if (
      !(await confirm({
        title: `Delete “${draft.name || "Untitled automation"}”?`,
        description: "Its steps and run history are deleted with it.",
        confirmLabel: "Delete automation",
      }))
    )
      return;
    setDeleting(true);
    try {
      await baseDelete(`/api/bases/${baseId}/automations/${automation.id}`);
      onDeleted();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
      setDeleting(false);
    }
  };

  return (
    <div className="mx-auto max-w-[780px] px-6 py-6">
      <div className="mb-4 flex items-center gap-2">
        <Input
          value={draft.name}
          disabled={!canManage}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          className="h-9 text-[18px] font-semibold tracking-[-0.01em] shadow-none"
          aria-label="Automation name"
        />
        <label className="flex shrink-0 items-center gap-2 text-[13px] text-[var(--text-secondary)]">
          <span className="min-w-[22px] text-right">{draft.enabled ? "On" : "Off"}</span>
          <Switch
            checked={!!draft.enabled}
            disabled={!canManage || saving}
            onCheckedChange={(v) => void save({ enabled: v })}
          />
        </label>
      </div>
      {automation.failureStreak > 0 || automation.lastError ? (
        <div className="mb-4 flex items-start gap-2 rounded-[6px] bg-[var(--color-bg-orange)] px-3 py-2 text-[13px]">
          <AlertCircle
            size={15}
            aria-hidden
            className="mt-0.5 shrink-0 text-[var(--color-text-orange)]"
          />
          <span className="min-w-0 [overflow-wrap:anywhere] [text-wrap:pretty]">
            {automation.lastError ?? "The last run failed."}
            {!automation.enabled && automation.failureStreak >= 5
              ? " It was turned off after repeated failures."
              : ""}
          </span>
        </div>
      ) : null}
      <div className="mb-2 flex items-center gap-3 text-[12px] text-[var(--text-tertiary)]">
        <span className="tabular-nums">
          {automation.runCount} run{automation.runCount === 1 ? "" : "s"}
        </span>
        {automation.lastRunAt ? <span>last {relativeTime(automation.lastRunAt)}</span> : null}
        <button
          type="button"
          aria-expanded={showRuns}
          className={cn(
            "easel-hover -mx-1 flex h-6 items-center gap-1 rounded-[6px] px-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]",
            showRuns && "text-[var(--text-secondary)]",
          )}
          onClick={() => {
            if (!showRuns) void loadRuns();
            setShowRuns((s) => !s);
          }}
        >
          <History size={14} aria-hidden /> Run history
        </button>
      </div>
      {showRuns ? (
        <RunHistory
          runs={runs}
          onPick={(r) => {
            setLastRun(r);
            setShowRuns(false);
          }}
          onRefresh={() => void loadRuns()}
        />
      ) : null}
      <div className="flex flex-col gap-3">
        <TriggerEditor
          trigger={draft.trigger}
          forms={forms}
          webhookUrl={
            automation.webhookUrl
              ? `${typeof window === "undefined" ? "" : window.location.origin}${new URL(automation.webhookUrl).pathname}`
              : null
          }
          onChange={(trigger) => setDraft({ ...draft, trigger })}
          onRegenerateWebhook={async () => {
            // Anything still posting to the old URL starts failing, so this is never silent.
            if (
              !(await confirm({
                title: "Regenerate this webhook URL?",
                description: "Anything still sending to the current URL stops working.",
                confirmLabel: "Regenerate URL",
              }))
            )
              return;
            if (await save({ regenerateWebhook: true } as Partial<AutomationInput>))
              toast("New webhook URL generated");
          }}
        />
        <StepList
          steps={draft.steps}
          ctx={ctx}
          onChange={(steps) => setDraft({ ...draft, steps })}
        />
      </div>
      {canManage ? (
        <div className="sticky bottom-0 mt-6 flex items-center gap-2 border-t border-[var(--border)] bg-[var(--bg-primary)] py-3">
          <Button variant="primary" loading={saving} disabled={!dirty} onClick={() => void save()}>
            Save
          </Button>
          {dirty ? (
            <Button
              variant="subtle"
              onClick={() =>
                setDraft({
                  name: automation.name,
                  enabled: automation.enabled,
                  trigger: automation.trigger,
                  steps: automation.steps,
                })
              }
            >
              Discard changes
            </Button>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            {triggerTable ||
            draft.trigger.type === "form_submitted" ||
            draft.trigger.type === "button" ? (
              <Input
                value={testRecord}
                onChange={(e) => setTestRecord(e.target.value.replace(/\D/g, ""))}
                placeholder="Record id (newest)"
                className="h-8 w-[150px]"
                aria-label="Test with record"
              />
            ) : null}
            <Button variant="outline" loading={testing} onClick={() => void test()}>
              Test run
            </Button>
            <Tooltip label="Delete automation">
              <Button
                size="icon"
                variant="subtle"
                aria-label="Delete automation"
                disabled={deleting}
                onClick={() => void remove()}
              >
                <Trash2 size={15} aria-hidden />
              </Button>
            </Tooltip>
          </div>
        </div>
      ) : null}
      {lastRun ? (
        <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
          Showing {lastRun.test ? "test " : ""}run from {relativeTime(lastRun.startedAt)} ·{" "}
          {lastRun.status} · {lastRun.durationMs ?? 0} ms ·{" "}
          <button
            type="button"
            className="underline underline-offset-2 hover:text-[var(--text-secondary)]"
            onClick={() => setLastRun(null)}
          >
            Hide
          </button>
        </p>
      ) : null}
    </div>
  );
}

function RunHistory({
  runs,
  onPick,
  onRefresh,
}: { runs: RunDTO[] | null; onPick: (r: RunDTO) => void; onRefresh: () => void }) {
  return (
    <div className="mb-4 rounded-[8px] border border-[var(--border)]">
      <div className="flex h-9 items-center border-b border-[var(--border)] px-3 text-[13px] font-medium">
        Recent runs
        <Button size="xs" variant="subtle" className="ml-auto" onClick={onRefresh}>
          <RefreshCw size={14} aria-hidden /> Refresh
        </Button>
      </div>
      <div className="easel-scroll max-h-[260px] overflow-y-auto">
        {runs === null ? <Skeleton className="m-3 h-[60px]" /> : null}
        {runs?.length === 0 ? (
          <EmptyState
            compact
            className="py-6"
            icon={<History size={16} />}
            title="No runs yet"
            description="Runs appear here once the trigger fires or you start a test run."
          />
        ) : null}
        {runs?.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onPick(r)}
            className="easel-hover flex h-9 w-full items-center gap-2 border-b border-[var(--border)] px-3 text-left text-[13px] last:border-0 hover:bg-[var(--bg-hover)]"
          >
            {r.status === "ok" ? (
              <CheckCircle2
                size={14}
                aria-label="Succeeded"
                className="shrink-0 text-[var(--color-text-green)]"
              />
            ) : r.status === "error" ? (
              <AlertCircle
                size={14}
                aria-label="Failed"
                className="shrink-0 text-[var(--danger)]"
              />
            ) : (
              <Clock
                size={14}
                aria-label={r.status === "waiting" ? "Waiting" : "Running"}
                className="shrink-0 text-[var(--text-tertiary)]"
              />
            )}
            <span className="shrink-0">{relativeTime(r.startedAt)}</span>
            {r.test ? (
              <span className="shrink-0 rounded-[4px] bg-[var(--bg-active)] px-1 text-[11px] text-[var(--text-secondary)]">
                Test
              </span>
            ) : null}
            <span
              className={cn(
                "min-w-0 truncate",
                r.error ? "text-[var(--danger-text)]" : "text-[var(--text-secondary)]",
              )}
            >
              {r.error ?? `${r.log.length} step${r.log.length === 1 ? "" : "s"}`}
            </span>
            <span className="ml-auto shrink-0 tabular-nums text-[var(--text-tertiary)]">
              {r.durationMs ?? "…"} ms
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
