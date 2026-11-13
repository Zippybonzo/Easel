"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { Button, iconButtonSmClass } from "@/ui/button";
import {
  Database,
  ExternalLink,
  FileText,
  Loader2,
  type LucideIcon,
  MousePointerClick,
  Plus,
  Settings2,
  TextCursorInput,
  X,
} from "@/ui/icons";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import {
  type AddPageAction,
  type ButtonAction,
  PRESET_TYPES,
  type PresetProperty,
  actionProblem,
  describeAction,
  parseButtonActions,
  presetValues,
  safeOpenUrl,
  serialiseButtonActions,
} from "../button-actions";
import { clearFreshBlock, isFreshBlock } from "./editor-context";
import { SearchList } from "./search-list";

type DatabaseSchema = { title: string; properties: PresetProperty[] };

const schemaCache = new Map<string, Promise<DatabaseSchema>>();

function loadSchema(databaseId: string): Promise<DatabaseSchema> {
  let hit = schemaCache.get(databaseId);
  if (!hit) {
    hit = apiGet<DatabaseSchema>(`/api/databases/${databaseId}`);
    hit.catch(() => schemaCache.delete(databaseId));
    schemaCache.set(databaseId, hit);
  }
  return hit;
}

const ACTION_CHOICES: { type: ButtonAction["type"]; label: string; icon: LucideIcon }[] = [
  { type: "insert_blocks", label: "Insert blocks", icon: TextCursorInput },
  { type: "add_page", label: "Add page to…", icon: Database },
  { type: "open_page", label: "Open page", icon: FileText },
  { type: "open_url", label: "Open URL", icon: ExternalLink },
];

const blankAction = (type: ButtonAction["type"]): ButtonAction => {
  if (type === "insert_blocks") return { type, markdown: "" };
  if (type === "add_page") return { type, databaseId: "", inputs: {} };
  if (type === "open_page") return { type, pageId: "" };
  if (type === "open_url") return { type, url: "" };
  return { type: "edit_property", databaseId: "", values: {} };
};

function PresetInputs({
  action,
  onChange,
}: {
  action: AddPageAction;
  onChange: (next: AddPageAction) => void;
}) {
  const [schema, setSchema] = useState<DatabaseSchema | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    loadSchema(action.databaseId)
      .then((s) => !cancelled && setSchema(s))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [action.databaseId]);

  if (failed)
    return (
      <div className="py-1 text-[12px] text-[var(--danger)]">
        Couldn’t load this database’s properties
      </div>
    );
  if (!schema)
    return <div className="py-1 text-[12px] text-[var(--text-tertiary)]">Loading properties…</div>;
  const editable = schema.properties.filter((p) => PRESET_TYPES.has(p.type));
  const set = (id: string, value: string) =>
    onChange({ ...action, inputs: { ...(action.inputs ?? {}), [id]: value } });

  return (
    <div className="mt-1 flex flex-col gap-1">
      {editable.map((p) => {
        const value = action.inputs?.[p.id] ?? "";
        return (
          <div key={p.id} className="flex items-center gap-2">
            <span className="w-[96px] shrink-0 truncate text-[13px] text-[var(--text-secondary)]">
              {p.name}
            </span>
            {p.type === "checkbox" ? (
              <Switch
                checked={value === "true"}
                onCheckedChange={(on) => set(p.id, on ? "true" : "")}
              />
            ) : p.type === "select" || p.type === "status" || p.type === "multi_select" ? (
              <Select
                value={value || "__none"}
                onValueChange={(v) => set(p.id, v === "__none" ? "" : v)}
                options={[
                  { value: "__none", label: "Empty" },
                  ...(p.options ?? []).map((o) => ({ value: o.id, label: o.name })),
                ]}
                className="h-7 min-w-0 flex-1 justify-between"
              />
            ) : (
              <Input
                value={value}
                placeholder={p.type === "date" ? "Today, next Monday…" : "Empty"}
                onChange={(e) => set(p.id, e.target.value)}
                className="h-7 min-w-0 flex-1"
              />
            )}
          </div>
        );
      })}
      {!editable.length ? (
        <div className="text-[12px] text-[var(--text-tertiary)]">No properties to preset</div>
      ) : null}
    </div>
  );
}

function ActionEditor({
  action,
  onChange,
  onRemove,
}: {
  action: ButtonAction;
  onChange: (next: ButtonAction) => void;
  onRemove: () => void;
}) {
  const [picking, setPicking] = useState(
    (action.type === "add_page" && !action.databaseId) ||
      (action.type === "open_page" && !action.pageId),
  );
  const problem = actionProblem(action);

  return (
    <div className="rounded-[8px] border border-[var(--border)] p-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--text-primary)]">
          {describeAction(action)}
        </span>
        <Tooltip label="Remove action">
          <button
            type="button"
            className={iconButtonSmClass}
            aria-label="Remove action"
            onClick={onRemove}
          >
            <X size={14} aria-hidden />
          </button>
        </Tooltip>
      </div>
      {action.type === "insert_blocks" ? (
        <Textarea
          rows={4}
          value={action.markdown ?? ""}
          placeholder={"Write what to insert. Markdown works:\n- [ ] Task\n## Heading"}
          onChange={(e) => onChange({ ...action, markdown: e.target.value })}
          className="mt-1.5 font-mono text-[12px]"
        />
      ) : null}
      {action.type === "open_url" ? (
        <Input
          value={action.url}
          type="url"
          aria-label="URL to open"
          placeholder="https://example.com"
          onChange={(e) => onChange({ ...action, url: e.target.value })}
          className="mt-1.5 h-7"
        />
      ) : null}
      {(action.type === "add_page" || action.type === "open_page") && picking ? (
        <div className="mt-1.5 overflow-hidden rounded-[8px] border border-[var(--border)]">
          <SearchList
            kind={action.type === "add_page" ? "database" : "page"}
            onSelect={(target) => {
              setPicking(false);
              if (action.type === "add_page")
                onChange({
                  ...action,
                  databaseId: target.id,
                  databaseTitle: target.title,
                  inputs: {},
                });
              else onChange({ ...action, pageId: target.id, title: target.title });
            }}
          />
        </div>
      ) : null}
      {(action.type === "add_page" && action.databaseId) ||
      (action.type === "open_page" && action.pageId) ? (
        !picking ? (
          <button
            type="button"
            className="easel-hover mt-1 flex h-7 w-full items-center gap-1.5 rounded-[8px] px-1.5 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            onClick={() => setPicking(true)}
          >
            <PageIcon
              icon={null}
              size={14}
              kind={action.type === "add_page" ? "database" : "page"}
            />
            <span className="min-w-0 truncate">
              {action.type === "add_page"
                ? action.databaseTitle || "Database"
                : action.title || "Page"}
            </span>
            <span className="ml-auto shrink-0 text-[12px] text-[var(--text-tertiary)]">Change</span>
          </button>
        ) : null
      ) : null}
      {action.type === "add_page" && action.databaseId && !picking ? (
        <PresetInputs action={action} onChange={onChange} />
      ) : null}
      {problem ? (
        <div className="mt-1 text-[12px] text-[var(--text-secondary)]">{problem}</div>
      ) : null}
    </div>
  );
}

function ButtonConfig({ block, editor, onDone }: { block: any; editor: any; onDone: () => void }) {
  const [label, setLabel] = useState<string>(block.props.label);
  const [primary, setPrimary] = useState(block.props.style === "primary");
  const [actions, setActions] = useState<ButtonAction[]>(() =>
    parseButtonActions(block.props.actions),
  );
  const nameId = useId();

  const save = () => {
    editor.updateBlock(block.id, {
      props: {
        label: label.trim() || "New button",
        style: primary ? "primary" : "default",
        actions: serialiseButtonActions(actions),
      },
    });
    onDone();
  };

  return (
    <div className="flex flex-col gap-2 p-3">
      <label htmlFor={nameId} className="text-[12px] font-medium text-[var(--text-tertiary)]">
        Button name
      </label>
      <Input
        id={nameId}
        autoFocus
        value={label}
        placeholder="New button"
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          }
        }}
        className="h-8"
      />
      <label className="flex min-h-[30px] items-center justify-between gap-2 text-[14px] text-[var(--text-primary)]">
        Highlight button
        <Switch checked={primary} onCheckedChange={setPrimary} />
      </label>
      <div className="mt-1 text-[12px] font-medium text-[var(--text-tertiary)]">When clicked</div>
      {actions.map((action, index) => (
        <ActionEditor
          key={`${action.type}:${index}`}
          action={action}
          onChange={(next) => setActions((list) => list.map((a, i) => (i === index ? next : a)))}
          onRemove={() => setActions((list) => list.filter((_, i) => i !== index))}
        />
      ))}
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            className="easel-hover flex h-7 items-center gap-1.5 self-start rounded-[8px] px-1.5 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
          >
            <Plus size={14} aria-hidden />
            Add action
          </button>
        </MenuTrigger>
        <MenuContent>
          {ACTION_CHOICES.map((choice) => (
            <MenuItem
              key={choice.type}
              icon={<choice.icon size={15} />}
              onSelect={() => setActions((list) => [...list, blankAction(choice.type)])}
            >
              {choice.label}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
      <div className="flex justify-end gap-2 pt-1">
        <Button size="sm" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" onClick={save}>
          Done
        </Button>
      </div>
    </div>
  );
}

function ButtonView({ block, editor }: { block: any; editor: any }) {
  const router = useRouter();
  const { toast } = useToast();
  const [running, setRunning] = useState(false);
  const [configOpen, setConfigOpen] = useState(() => editor.isEditable && isFreshBlock(block.id));
  const actions = parseButtonActions(block.props.actions);

  useEffect(() => () => clearFreshBlock(block.id), [block.id]);

  const run = async () => {
    if (!actions.length) {
      if (editor.isEditable) setConfigOpen(true);
      else toast("This button has no actions yet");
      return;
    }
    setRunning(true);
    try {
      for (const action of actions) {
        if (actionProblem(action)) continue;
        if (action.type === "insert_blocks") {
          if (!editor.isEditable) {
            toast("You can’t edit this page");
            continue;
          }
          const blocks = action.markdown?.trim()
            ? await editor.tryParseMarkdownToBlocks(action.markdown)
            : (action.blocks ?? []);
          if (blocks.length) editor.insertBlocks(blocks, block.id, "after");
        } else if (action.type === "add_page") {
          const schema = await loadSchema(action.databaseId);
          const values = {
            ...(action.values ?? {}),
            ...presetValues(action.inputs, schema.properties),
          };
          await apiPost(`/api/databases/${action.databaseId}/rows`, { values });
          toast(`Added a page to ${schema.title || action.databaseTitle || "the database"}`, {
            tone: "success",
          });
        } else if (action.type === "open_page") {
          router.push(`/${action.pageId}`);
        } else if (action.type === "open_url") {
          const url = safeOpenUrl(action.url);
          if (url) window.open(url, "_blank", "noopener,noreferrer");
        } else if (action.type === "edit_property") {
          await apiPost(`/api/databases/${action.databaseId}/bulk-update`, {
            filter: action.filter ?? null,
            values: action.values ?? {},
          });
          toast("Pages updated", { tone: "success" });
        }
      }
    } catch (e) {
      toast((e as Error).message || "Couldn’t finish this button’s actions", { tone: "error" });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div contentEditable={false} className="group/button my-0.5 flex items-center gap-1">
      <Popover open={configOpen} onOpenChange={(open) => setConfigOpen(open && editor.isEditable)}>
        <PopoverAnchor asChild>
          <button
            type="button"
            onClick={run}
            disabled={running}
            aria-busy={running || undefined}
            className={cn(
              "easel-press inline-flex h-7 max-w-full items-center gap-1.5 rounded-[8px] px-2 text-[14px] font-medium disabled:cursor-default",
              block.props.style === "primary"
                ? "bg-[var(--accent-fill)] text-white hover:bg-[var(--accent-fill-hover)]"
                : "bg-[var(--bg-hover)] text-[var(--text-primary)] hover:bg-[var(--bg-active)]",
            )}
          >
            {running ? (
              <Loader2 size={14} aria-hidden className="easel-spin shrink-0" />
            ) : (
              <MousePointerClick size={14} aria-hidden className="shrink-0 opacity-70" />
            )}
            <span className="truncate">{block.props.label || "New button"}</span>
          </button>
        </PopoverAnchor>
        <PopoverContent className="w-[360px] p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
          <ButtonConfig block={block} editor={editor} onDone={() => setConfigOpen(false)} />
        </PopoverContent>
      </Popover>
      {editor.isEditable ? (
        <Tooltip label="Edit button">
          <button
            type="button"
            aria-label="Edit button"
            aria-expanded={configOpen}
            className={cn(
              iconButtonSmClass,
              "opacity-0 group-hover/button:opacity-100 group-focus-within/button:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100",
            )}
            onClick={() => setConfigOpen(true)}
          >
            <Settings2 size={14} aria-hidden />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

export const ActionButton = createReactBlockSpec(
  {
    type: "button",
    propSchema: {
      ...defaultProps,
      label: { default: "New button" },
      actions: { default: "[]" },
      style: { default: "default", values: ["default", "primary"] },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => <ButtonView block={block} editor={editor} />,
  },
);
