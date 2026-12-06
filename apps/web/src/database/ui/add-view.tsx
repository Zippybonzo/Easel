"use client";

import { SearchList } from "@/editor/blocks/search-list";
import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { Check, ChevronDown, CopyPlus, Database, Link2, Loader2, Plus } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useRef, useState } from "react";
import { sourceTitle } from "../sources";
import type { DatabaseStore } from "../store";
import { LayoutGrid } from "./layout-grid";
import type { LayoutId } from "./layout-meta";
import { Divider, PanelHeader, SectionLabel, rowClass } from "./settings-rows";
import { createDataSource, linkDataSource } from "./source-actions";
import { SourceThenLayout } from "./source-picker";

type Step = "pick" | "new-source" | "link-source" | "other-source";

export function AddViewButton({
  store,
  className,
  allowSources,
  linked,
  onCreateView,
  onCreated,
}: {
  store: DatabaseStore;
  className: string;
  allowSources: boolean;
  linked?: boolean;
  onCreateView: (layout: LayoutId, sourceId: string) => Promise<string | null>;
  onCreated: (viewId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("pick");
  // A created view takes focus (its name opens for editing), so the "+" must not take it back.
  const created = useRef(false);
  const done = (viewId: string) => {
    created.current = true;
    setOpen(false);
    setStep("pick");
    onCreated(viewId);
  };
  const finish = (viewId: string | null) => {
    if (viewId) done(viewId);
    else {
      setOpen(false);
      setStep("pick");
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setStep("pick");
      }}
    >
      <Tooltip label="Add a view" disabled={open}>
        <PopoverTrigger asChild>
          <button type="button" className={className} aria-label="Add a view">
            <Plus size={16} />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="start"
        className={cn(
          "overscroll-contain",
          step === "other-source" ? "w-[380px] p-0" : "w-[380px] p-1.5",
        )}
        onOpenAutoFocus={(e) => {
          created.current = false;
          if (step === "pick") return;
          e.preventDefault();
        }}
        onCloseAutoFocus={(e) => {
          if (created.current) e.preventDefault();
        }}
      >
        {step === "pick" ? (
          <PickLayout
            store={store}
            allowSources={allowSources}
            linked={linked}
            onCreateView={onCreateView}
            onDone={finish}
            onStep={setStep}
          />
        ) : step === "other-source" ? (
          <SourceThenLayout
            onCreate={async (db, layout) => finish(await onCreateView(layout, db.id))}
          />
        ) : step === "new-source" ? (
          <NewSource store={store} onBack={() => setStep("pick")} onDone={done} />
        ) : (
          <LinkSource store={store} onBack={() => setStep("pick")} onDone={done} />
        )}
      </PopoverContent>
    </Popover>
  );
}

function PickLayout({
  store,
  allowSources,
  linked,
  onCreateView,
  onDone,
  onStep,
}: {
  store: DatabaseStore;
  allowSources: boolean;
  linked?: boolean;
  onCreateView: (layout: LayoutId, sourceId: string) => Promise<string | null>;
  onDone: (viewId: string | null) => void;
  onStep: (step: Step) => void;
}) {
  const { sources, source } = store;
  const choices = sources.filter((s) => s.accessible);
  const [sourceId, setSourceId] = useState(source?.id ?? choices[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const chosen = choices.find((s) => s.id === sourceId) ?? choices[0];

  const create = async (layout: LayoutId) => {
    if (busy || !chosen) return;
    setBusy(true);
    try {
      onDone(await onCreateView(layout, chosen.id));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col">
      <div className="flex h-[30px] items-center justify-between gap-2 px-2">
        <span className="text-[12px] font-medium text-[var(--text-secondary)]">Add a new view</span>
        {busy ? <Loader2 size={14} className="easel-spin text-[var(--text-tertiary)]" /> : null}
      </div>
      {choices.length > 1 ? (
        <Menu modal={false}>
          <MenuTrigger asChild>
            <button
              type="button"
              className={cn(rowClass, "mb-1 data-[state=open]:bg-[var(--bg-hover)]")}
            >
              <span className="shrink-0 text-[var(--text-secondary)]">Source</span>
              <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
                <PageIcon icon={chosen?.icon} size={14} kind="database" />
                <span className="truncate">{chosen ? sourceTitle(chosen) : ""}</span>
                <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
              </span>
            </button>
          </MenuTrigger>
          <MenuContent align="end" className="w-[240px]">
            {choices.map((s) => (
              <MenuItem
                key={s.id}
                icon={<PageIcon icon={s.icon} size={15} kind="database" />}
                onSelect={() => setSourceId(s.id)}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate">{sourceTitle(s)}</span>
                  {s.id === chosen?.id ? (
                    <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
                  ) : null}
                </span>
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      ) : null}
      <LayoutGrid onSelect={create} autoFocus />
      {linked ? (
        <>
          <Divider />
          <button type="button" className={rowClass} onClick={() => onStep("other-source")}>
            <Database size={15} className="shrink-0 text-[var(--text-secondary)]" />
            View of another data source
          </button>
        </>
      ) : null}
      {allowSources ? (
        <>
          <Divider />
          <button type="button" className={rowClass} onClick={() => onStep("new-source")}>
            <CopyPlus size={15} className="shrink-0 text-[var(--text-secondary)]" />
            New data source
          </button>
          <button type="button" className={rowClass} onClick={() => onStep("link-source")}>
            <Link2 size={15} className="shrink-0 text-[var(--text-secondary)]" />
            Link existing data source
          </button>
        </>
      ) : null}
    </div>
  );
}

export function NewSource({
  store,
  onBack,
  onDone,
}: {
  store: DatabaseStore;
  onBack: () => void;
  onDone: (viewId: string) => void;
}) {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [layout, setLayout] = useState<LayoutId>("table");
  const [busy, setBusy] = useState(false);
  const containerId = store.container?.pageId;

  const submit = async () => {
    if (!containerId || busy) return;
    setBusy(true);
    try {
      const added = await createDataSource(containerId, title.trim(), layout);
      await store.refresh();
      onDone(added.view.id);
    } catch (e) {
      toast((e as Error).message || "Could not create the data source", { tone: "error" });
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col">
      <PanelHeader title="New data source" onBack={onBack} />
      <p className="px-2 pb-2 text-[13px] leading-[18px] text-[var(--text-secondary)]">
        A data source has its own properties and pages. It shows up in this database as a new view.
      </p>
      <div className="px-2 pb-2">
        <Input
          autoFocus
          aria-label="Data source name"
          placeholder="Untitled data source"
          value={title}
          maxLength={2000}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
        />
      </div>
      <SectionLabel>Start with</SectionLabel>
      <LayoutGrid value={layout} onSelect={setLayout} />
      <div className="flex justify-end px-1 pb-0.5 pt-2">
        <Button variant="primary" size="sm" loading={busy} onClick={() => void submit()}>
          Create data source
        </Button>
      </div>
    </div>
  );
}

export function LinkSource({
  store,
  onBack,
  onDone,
}: {
  store: DatabaseStore;
  onBack: () => void;
  onDone: (viewId: string) => void;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const containerId = store.container?.pageId;

  return (
    <div className="flex flex-col">
      <PanelHeader title="Link existing data source" onBack={onBack} />
      <p className="px-2 pb-1.5 text-[13px] leading-[18px] text-[var(--text-secondary)]">
        Bring another database into this one. Its pages stay where they are and keep their own
        permissions.
      </p>
      {busy ? (
        <div className="flex items-center gap-2 px-2 py-3 text-[13px] text-[var(--text-secondary)]">
          <Loader2 size={14} className="easel-spin" /> Linking…
        </div>
      ) : (
        <div className="-mx-1.5 -mb-1.5 border-t border-[var(--border)]">
          <SearchList
            kind="database"
            placeholder="Search for a database…"
            exclude={store.sources.map((s) => s.id)}
            onSelect={async (target) => {
              if (!containerId) return;
              setBusy(true);
              try {
                const added = await linkDataSource(containerId, target.id);
                await store.refresh();
                onDone(added.view.id);
              } catch (e) {
                toast((e as Error).message || "Could not link that data source", {
                  tone: "error",
                });
                setBusy(false);
              }
            }}
          />
        </div>
      )}
    </div>
  );
}
