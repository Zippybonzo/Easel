"use client";

import { ApiError } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { operationToQuery } from "@/server/data-ops/query-text";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogBody, DialogContent } from "@/ui/dialog";
import {
  ChevronDown,
  Code2,
  Copy,
  Database,
  History,
  PlayCircle,
  RotateCcw,
  SquarePen,
  Trash2,
  Workflow,
  Zap,
} from "@/ui/icons";
import { Checkbox, Input, Select } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DatabaseStore } from "../../store";
import type { DatabaseDTO, PropertyDTO, RowDTO } from "../../types";
import { createAutomation, deleteAutomation } from "../automations/api";
import { PropertyCell } from "../cells";
import {
  type Assignment,
  type CombineMode,
  type DataOpsMode,
  type JoinCondition,
  LISTS,
  type OpenRequest,
  type OperationSpec,
  type PreviewResult,
  type RunDTO,
  type SavedOperationDTO,
  type SourceInfo,
  TEXTUAL,
  type ValueRef,
  type WriteMode,
  backgroundRun,
  constantAssignment,
  defaultMatchMode,
  deleteOperation,
  emptySource,
  initialSpec,
  keyable,
  listOperations,
  loadSource,
  missingPiece,
  modeOf,
  plural,
  previewOperation,
  relationsTo,
  revertRun,
  saveOperation,
  startRun,
  stepRun,
  updateOperation,
  writable,
} from "./api";
import {
  AddButton,
  Clause,
  DatabaseButton,
  DbChip,
  FilterButton,
  FormulaInput,
  KeySelect,
  ModeSelect,
  PropertySelect,
  RemoveButton,
  Word,
} from "./parts";
import { PreviewPanel } from "./preview";

const MODES: { id: DataOpsMode; label: string; icon: React.ReactNode }[] = [
  { id: "fill", label: "Fill from a database", icon: <Database size={14} aria-hidden /> },
  { id: "link", label: "Auto-link", icon: <Workflow size={14} aria-hidden /> },
  { id: "update", label: "Bulk edit", icon: <SquarePen size={14} aria-hidden /> },
];

const TITLES: Record<DataOpsMode, { title: string; description: string }> = {
  fill: {
    title: "Fill from another database",
    description: "Copy values from the matching row in another database.",
  },
  link: {
    title: "Auto-link a relation",
    description: "Link each row to the row in the related database that matches it.",
  },
  update: {
    title: "Bulk edit",
    description: "Set, copy or rewrite a property on every row that matches.",
  },
};

const PRESET_ROW: RowDTO = {
  id: "__operation",
  title: "",
  sortIndex: 0,
  createdAt: "",
  archived: false,
  values: {},
};

const COMBINE_OPTIONS: { value: CombineMode; label: string }[] = [
  { value: "first", label: "First match" },
  { value: "all", label: "All matches" },
  { value: "concat", label: "Joined as text" },
  { value: "sum", label: "Sum" },
  { value: "count", label: "Count" },
  { value: "min", label: "Smallest or earliest" },
  { value: "max", label: "Largest or latest" },
];

const singular = (title: string) => title.trim().toLowerCase().replace(/s$/, "");

function guessKey(target: PropertyDTO[], sourceTitle: string): PropertyDTO | undefined {
  const word = singular(sourceTitle);
  const text = target.filter((p) => TEXTUAL.has(p.type) && p.type !== "title");
  return (
    (word ? text.find((p) => p.name.toLowerCase().includes(word)) : undefined) ??
    text[0] ??
    target.find((p) => p.type === "title")
  );
}

const messageOf = (e: unknown, fallback: string) =>
  e instanceof ApiError || e instanceof Error ? e.message || fallback : fallback;

export function DataOpsDialog({
  store,
  request,
  onClose,
}: {
  store: DatabaseStore;
  request: OpenRequest;
  onClose: () => void;
}) {
  const database = store.database as DatabaseDTO;
  const { toast } = useToast();
  const confirm = useConfirm();
  const [mode, setMode] = useState<DataOpsMode>(request.mode ?? "fill");
  const [spec, setSpec] = useState<OperationSpec>(() =>
    initialSpec(request.mode ?? "fill", database, request.propertyId),
  );
  const [source, setSource] = useState<SourceInfo | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saved, setSaved] = useState<{
    canEdit: boolean;
    operations: SavedOperationDTO[];
    runs: RunDTO[];
  } | null>(null);
  const [editing, setEditing] = useState<SavedOperationDTO | null>(null);
  const [running, setRunning] = useState<RunDTO | null>(null);
  const [showQuery, setShowQuery] = useState(false);
  const runRef = useRef<RunDTO | null>(null);
  const closed = useRef(false);
  const previewSeq = useRef(0);

  const target = database.properties;
  const sourceId = spec.source?.databaseId || null;
  const pending = missingPiece(spec, mode);
  const activeSource = source && source.id === sourceId ? source : null;
  const specKey = JSON.stringify(spec);

  const refreshSaved = useCallback(async () => {
    try {
      setSaved(await listOperations(database.pageId));
    } catch {
      setSaved({ canEdit: false, operations: [], runs: [] });
    }
  }, [database.pageId]);

  useEffect(() => {
    void refreshSaved();
  }, [refreshSaved]);

  useEffect(() => {
    if (!request.operationId || !saved) return;
    const found = saved.operations.find((o) => o.id === request.operationId);
    if (found && editing?.id !== found.id) load(found);
  }, [saved, request.operationId]);

  useEffect(() => {
    if (!sourceId) return setSource(null);
    if (source?.id === sourceId) return;
    if (sourceId === database.pageId) {
      setSource({ id: sourceId, title: database.title, properties: target, icon: database.icon });
      return;
    }
    let live = true;
    loadSource(sourceId)
      .then((info) => live && setSource(info))
      .catch((e) => live && toast(messageOf(e, "Could not open that database"), { tone: "error" }));
    return () => {
      live = false;
    };
  }, [sourceId]);

  useEffect(() => {
    if (!source || !spec.source || spec.source.databaseId !== source.id) return;
    const join = spec.source.join;
    if (join.kind !== "match") return;
    const first = join.conditions[0]!;
    let changed = false;
    const conditions = join.conditions.map((c, i) => {
      if (i !== 0) return c;
      let next = c;
      if (c.source.kind === "property" && !c.source.propertyId) {
        const title = source.properties.find((p) => p.type === "title");
        if (title) {
          next = { ...next, source: { kind: "property", propertyId: title.id } };
          changed = true;
        }
      }
      if (c.target.kind === "property" && !c.target.propertyId) {
        const guess = guessKey(target, source.title);
        if (guess) {
          next = {
            ...next,
            target: { kind: "property", propertyId: guess.id },
            mode: defaultMatchMode(guess),
          };
          changed = true;
        }
      }
      return next;
    });
    const assignments = spec.assignments.map((a) => {
      if (a.value.kind !== "source" || a.value.propertyId) return a;
      const prop = target.find((p) => p.id === a.propertyId);
      const same = source.properties.find(
        (p) => prop && p.name.toLowerCase() === prop.name.toLowerCase(),
      );
      if (!same) return a;
      changed = true;
      return { ...a, value: { kind: "source" as const, propertyId: same.id } };
    });
    if (changed && first)
      setSpec((s) => ({
        ...s,
        source: s.source ? { ...s.source, join: { kind: "match", conditions } } : s.source,
        assignments,
      }));
  }, [source]);

  useEffect(() => {
    if (pending) {
      setPreview(null);
      setPreviewError(null);
      setPreviewing(false);
      return;
    }
    const seq = ++previewSeq.current;
    setPreviewing(true);
    const timer = setTimeout(async () => {
      try {
        const res = await previewOperation(spec);
        if (seq !== previewSeq.current) return;
        setPreview(res.preview);
        setPreviewError(null);
      } catch (e) {
        if (seq !== previewSeq.current) return;
        setPreview(null);
        setPreviewError(messageOf(e, "Could not preview this"));
      } finally {
        if (seq === previewSeq.current) setPreviewing(false);
      }
    }, 320);
    return () => clearTimeout(timer);
  }, [specKey, pending]);

  useEffect(
    () => () => {
      closed.current = true;
      const run = runRef.current;
      if (run?.status === "running") void backgroundRun(run.databaseId, run.id).catch(() => {});
    },
    [],
  );

  function load(op: SavedOperationDTO) {
    setEditing(op);
    setMode(modeOf(op.spec));
    setSpec(op.spec);
  }

  const switchMode = (next: DataOpsMode) => {
    if (next === mode) return;
    setMode(next);
    setEditing(null);
    const keep = spec.filter;
    const assigned = spec.assignments[0]?.propertyId;
    const fresh = initialSpec(next, database, next === "link" ? undefined : assigned);
    if (next === "fill" && spec.source && mode === "link")
      fresh.source = { ...spec.source, createMissing: false };
    setSpec({ ...fresh, filter: keep });
  };

  const patch = (next: Partial<OperationSpec>) => setSpec((s) => ({ ...s, ...next }));
  const patchSource = (next: Partial<NonNullable<OperationSpec["source"]>>) =>
    setSpec((s) => ({ ...s, source: s.source ? { ...s.source, ...next } : s.source }));
  const setAssignment = (index: number, next: Assignment) =>
    setSpec((s) => ({ ...s, assignments: s.assignments.map((a, i) => (i === index ? next : a)) }));

  const run = async () => {
    if (!preview) return;
    const total = preview.totals.changed + preview.totals.linkingNew;
    setRunning({
      id: "",
      databaseId: database.pageId,
      operationId: null,
      status: "running",
      total,
      processed: 0,
      rowsChanged: 0,
      cellsChanged: 0,
      created: 0,
      error: null,
      createdBy: "",
      createdAt: "",
      finishedAt: null,
      summary: "",
    });
    try {
      const unchanged = editing && JSON.stringify(editing.spec) === specKey;
      let current = (
        await startRun(database.pageId, unchanged ? { operationId: editing.id } : { spec })
      ).run;
      runRef.current = current;
      while (current.status === "running" && !closed.current) {
        setRunning(current);
        current = (await stepRun(database.pageId, current.id)).run;
        runRef.current = current;
      }
      if (closed.current) return;
      finish(current);
    } catch (e) {
      setRunning(null);
      toast(messageOf(e, "The operation failed"), { tone: "error" });
    }
  };

  const undo = async (r: RunDTO) => {
    try {
      const { skipped } = await revertRun(database.pageId, r.id);
      store.refresh();
      toast(
        skipped
          ? `Undone. ${plural(skipped, "cell")} edited since ${skipped === 1 ? "was" : "were"} left as ${skipped === 1 ? "it was" : "they were"}.`
          : "Undone",
      );
      void refreshSaved();
    } catch (e) {
      toast(messageOf(e, "Could not undo"), { tone: "error" });
    }
  };

  const finish = (r: RunDTO) => {
    store.refresh();
    runRef.current = null;
    toast(r.rowsChanged || r.created ? r.summary : "Nothing needed changing", {
      tone: "success",
      duration: 10000,
      action:
        r.rowsChanged || r.created ? { label: "Undo", onClick: () => void undo(r) } : undefined,
    });
    onClose();
  };

  const runSaved = async (op: SavedOperationDTO) => {
    try {
      let current = (await startRun(database.pageId, { operationId: op.id })).run;
      runRef.current = current;
      while (current.status === "running" && !closed.current) {
        setRunning(current);
        current = (await stepRun(database.pageId, current.id)).run;
        runRef.current = current;
      }
      if (!closed.current) finish(current);
    } catch (e) {
      setRunning(null);
      toast(messageOf(e, "The operation failed"), { tone: "error" });
    }
  };

  const removeSaved = async (op: SavedOperationDTO) => {
    if (
      !(await confirm({
        title: `Delete the saved operation “${op.name}”?`,
        description: op.automationId
          ? "The automation that runs it will stop working. Changes it already made are kept."
          : "Changes it already made are kept.",
        confirmLabel: "Delete operation",
      }))
    )
      return;
    try {
      await deleteOperation(database.pageId, op.id);
      if (editing?.id === op.id) setEditing(null);
      void refreshSaved();
    } catch (e) {
      toast(messageOf(e, "Could not delete it"), { tone: "error" });
    }
  };

  const query = useMemo(
    () =>
      operationToQuery(
        spec,
        { title: database.title, properties: target },
        source ? { title: source.title, properties: source.properties } : null,
      ),
    [specKey, source, database.title, target],
  );

  const heading = TITLES[mode];
  const changes = preview ? preview.totals.changed + preview.totals.linkingNew : 0;
  const progress = running?.total ? Math.min(1, running.processed / running.total) : 0;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (runRef.current?.status === "running")
          toast("Still updating in the background. Refresh to see the rest.");
        onClose();
      }}
    >
      <DialogContent maxWidth={840} className="dops-dialog">
        <div className="dops-head">
          <div className="min-w-0 flex-1">
            <DialogPrimitive.Title className="dops-title">
              {editing ? editing.name : heading.title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="dops-subtitle">
              {heading.description}
            </DialogPrimitive.Description>
          </div>
          <SavedMenu
            saved={saved}
            onLoad={load}
            onRun={(op) => void runSaved(op)}
            onDelete={(op) => void removeSaved(op)}
            onUndo={(r) => void undo(r)}
          />
        </div>
        <div className="dops-modes" role="tablist" aria-label="Kind of operation">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              className="dops-mode-tab"
              onClick={() => switchMode(m.id)}
            >
              {m.icon}
              {m.label}
            </button>
          ))}
        </div>

        <DialogBody className="dops-body">
          <div className="dops-builder">
            <Clause label="For rows in">
              <DbChip title={database.title} icon={database.icon} />
              <FilterButton
                properties={target}
                filter={spec.filter}
                onChange={(filter) => patch({ filter })}
              />
            </Clause>

            {mode === "fill" ? (
              <FillClauses
                spec={spec}
                target={target}
                source={activeSource}
                databaseId={database.pageId}
                onSource={(db) =>
                  setSpec((s) => ({
                    ...s,
                    source: { ...emptySource(db.id), multiple: s.source?.multiple ?? "first" },
                    assignments: s.assignments.map((a) =>
                      a.value.kind === "source" || a.value.kind === "link"
                        ? { ...a, value: { kind: "source", propertyId: "" } }
                        : a,
                    ),
                  }))
                }
                patchSource={patchSource}
              />
            ) : null}

            {mode === "link" ? (
              <LinkClauses
                spec={spec}
                target={target}
                source={activeSource}
                onRelation={(relation) =>
                  setSpec((s) => {
                    const db = relation.config?.targetDatabaseId ?? "";
                    const same = s.source?.databaseId === db;
                    return {
                      ...s,
                      source: same && s.source ? s.source : { ...emptySource(db), filter: null },
                      assignments: [
                        {
                          propertyId: relation.id,
                          value: { kind: "link" },
                          write: s.assignments[0]?.write ?? "overwrite",
                        },
                      ],
                    };
                  })
                }
                patchSource={patchSource}
                setWrite={(write) =>
                  setSpec((s) => ({
                    ...s,
                    assignments: s.assignments.map((a) => ({ ...a, write })),
                  }))
                }
              />
            ) : null}

            {mode !== "link" ? (
              <Clause label={mode === "fill" ? "Then set" : "Set"}>
                <div className="dops-stack">
                  {spec.assignments.map((a, index) => (
                    <AssignmentRow
                      key={index}
                      assignment={a}
                      mode={mode}
                      target={target}
                      source={activeSource}
                      combining={spec.source?.multiple === "combine"}
                      taken={spec.assignments
                        .filter((_, i) => i !== index)
                        .map((x) => x.propertyId)}
                      onChange={(next) => setAssignment(index, next)}
                      onRemove={
                        spec.assignments.length > 1
                          ? () =>
                              setSpec((s) => ({
                                ...s,
                                assignments: s.assignments.filter((_, i) => i !== index),
                              }))
                          : undefined
                      }
                    />
                  ))}
                  {spec.assignments.length < 10 ? (
                    <AddButton
                      onClick={() => {
                        const used = new Set(spec.assignments.map((a) => a.propertyId));
                        const prop = target.find((p) => writable(p) && !used.has(p.id));
                        if (!prop) return;
                        setSpec((s) => ({
                          ...s,
                          assignments: [
                            ...s.assignments,
                            mode === "fill"
                              ? {
                                  propertyId: prop.id,
                                  value: { kind: "source", propertyId: "" },
                                  write: "overwrite",
                                }
                              : constantAssignment(prop),
                          ],
                        }));
                      }}
                    >
                      Set another property
                    </AddButton>
                  ) : null}
                </div>
              </Clause>
            ) : null}

            {mode === "fill" ? (
              <Clause label="If several match">
                <Select
                  className="dops-select"
                  value={spec.source?.multiple ?? "first"}
                  onValueChange={(v) => patchSource({ multiple: v as "first" })}
                  options={[
                    { value: "first", label: "Use the first match" },
                    { value: "combine", label: "Combine the matches" },
                    { value: "skip", label: "Leave the row as it is" },
                  ]}
                />
              </Clause>
            ) : null}

            <div className="dops-query-toggle">
              <button
                type="button"
                className="dops-link"
                aria-expanded={showQuery}
                onClick={() => setShowQuery((v) => !v)}
              >
                <Code2 size={14} aria-hidden />
                {showQuery ? "Hide query" : "Show as query"}
              </button>
            </div>
            {showQuery ? (
              <div className="dops-query">
                <pre>{query}</pre>
                <Tooltip label="Copy query" side="left">
                  <button
                    type="button"
                    className="dops-copy"
                    aria-label="Copy query"
                    onClick={() => {
                      navigator.clipboard.writeText(query).then(
                        () => toast("Query copied"),
                        () => toast("Could not copy the query", { tone: "error" }),
                      );
                    }}
                  >
                    <Copy size={14} aria-hidden />
                  </button>
                </Tooltip>
              </div>
            ) : null}
          </div>

          <PreviewPanel
            preview={preview}
            loading={previewing}
            error={previewError}
            pending={pending}
            properties={target}
            sourceTitle={mode === "update" ? null : (activeSource?.title ?? null)}
          />
        </DialogBody>

        <div className="dops-foot">
          {running ? (
            <div className="dops-progress-wrap" role="status" aria-live="polite">
              <div className="dops-progress" aria-hidden>
                <span style={{ width: `${Math.max(4, progress * 100)}%` }} />
              </div>
              <span className="dops-progress-label">
                {running.created && !running.processed
                  ? `Created ${plural(running.created, "row")}…`
                  : `Updating ${running.processed.toLocaleString("en-GB")} of ${running.total.toLocaleString("en-GB")}…`}
              </span>
            </div>
          ) : (
            <SaveButton
              databaseId={database.pageId}
              spec={spec}
              mode={mode}
              editing={editing}
              disabled={!!pending || !!previewError || !saved?.canEdit}
              onSaved={(op) => {
                setEditing(op);
                void refreshSaved();
              }}
            />
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button variant="subtle" onClick={onClose}>
              {running ? "Continue in background" : "Cancel"}
            </Button>
            <Button
              variant="primary"
              loading={!!running}
              disabled={!preview || !changes || previewing || !!previewError || !saved?.canEdit}
              onClick={() => void run()}
            >
              {changes ? `Update ${plural(changes, "row")}` : "Update rows"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FillClauses({
  spec,
  target,
  source,
  databaseId,
  onSource,
  patchSource,
}: {
  spec: OperationSpec;
  target: PropertyDTO[];
  source: SourceInfo | null;
  databaseId: string;
  onSource: (db: { id: string; title: string; icon?: unknown }) => void;
  patchSource: (next: Partial<NonNullable<OperationSpec["source"]>>) => void;
}) {
  const s = spec.source;
  const relations = relationsTo(target, s?.databaseId);
  return (
    <>
      <Clause label="Find the row in">
        <DatabaseButton
          value={
            s?.databaseId
              ? { id: s.databaseId, title: source?.title ?? "…", icon: source?.icon }
              : null
          }
          onSelect={onSource}
        />
        {s?.databaseId && source ? (
          <FilterButton
            properties={source.properties}
            filter={s.filter}
            onChange={(filter) => patchSource({ filter })}
            everything="Any row"
          />
        ) : null}
        {s?.databaseId === databaseId ? <Word>(the same database)</Word> : null}
      </Clause>
      {s?.databaseId && source ? (
        <Clause label="Where">
          <JoinEditor
            spec={spec}
            target={target}
            source={source}
            relations={relations}
            patchSource={patchSource}
          />
        </Clause>
      ) : null}
    </>
  );
}

function JoinEditor({
  spec,
  target,
  source,
  relations,
  patchSource,
  allowRelation = true,
}: {
  spec: OperationSpec;
  target: PropertyDTO[];
  source: SourceInfo;
  relations: PropertyDTO[];
  patchSource: (next: Partial<NonNullable<OperationSpec["source"]>>) => void;
  allowRelation?: boolean;
}) {
  const join = spec.source!.join;
  const conditions = join.kind === "match" ? join.conditions : [];
  const setConditions = (next: JoinCondition[]) =>
    patchSource({ join: { kind: "match", conditions: next } });
  const keyTargets = target.filter(keyable);
  const keySources = source.properties.filter(keyable);

  return (
    <div className="dops-stack">
      {allowRelation && relations.length ? (
        <Select
          className="dops-select self-start"
          value={join.kind === "relation" ? join.propertyId : "match"}
          onValueChange={(v) =>
            patchSource({
              join: v === "match" ? emptySource().join : { kind: "relation", propertyId: v },
            })
          }
          options={[
            { value: "match", label: "Values match" },
            ...relations.map((r) => ({ value: r.id, label: `It is already linked in ${r.name}` })),
          ]}
        />
      ) : null}
      {join.kind === "match"
        ? conditions.map((c, i) => (
            <div key={i} className="dops-condition">
              {i > 0 ? <Word>and</Word> : null}
              <KeySelect
                properties={keyTargets}
                value={c.target}
                placeholder="Property"
                onChange={(ref) => {
                  const prop =
                    ref.kind === "property"
                      ? target.find((p) => p.id === ref.propertyId)
                      : undefined;
                  setConditions(
                    conditions.map((x, j) =>
                      j === i
                        ? { ...x, target: ref, mode: prop ? defaultMatchMode(prop) : x.mode }
                        : x,
                    ),
                  );
                }}
              />
              <ModeSelect
                value={c.mode}
                onChange={(mode) =>
                  setConditions(conditions.map((x, j) => (j === i ? { ...x, mode } : x)))
                }
              />
              <span className="dops-key-side">
                <Word>{source.title}’s</Word>
                <KeySelect
                  properties={keySources}
                  value={c.source}
                  placeholder="Property"
                  onChange={(ref) =>
                    setConditions(conditions.map((x, j) => (j === i ? { ...x, source: ref } : x)))
                  }
                />
              </span>
              {conditions.length > 1 ? (
                <RemoveButton
                  label="Remove condition"
                  onClick={() => setConditions(conditions.filter((_, j) => j !== i))}
                />
              ) : null}
            </div>
          ))
        : null}
      {join.kind === "match" && conditions.length < 3 ? (
        <AddButton
          onClick={() =>
            setConditions([
              ...conditions,
              {
                target: { kind: "property", propertyId: "" },
                source: { kind: "property", propertyId: "" },
                mode: "ignore_case",
              },
            ])
          }
        >
          Add condition
        </AddButton>
      ) : null}
    </div>
  );
}

function LinkClauses({
  spec,
  target,
  source,
  onRelation,
  patchSource,
  setWrite,
}: {
  spec: OperationSpec;
  target: PropertyDTO[];
  source: SourceInfo | null;
  onRelation: (relation: PropertyDTO) => void;
  patchSource: (next: Partial<NonNullable<OperationSpec["source"]>>) => void;
  setWrite: (write: WriteMode) => void;
}) {
  const relations = relationsTo(target);
  const assignment = spec.assignments[0];
  const s = spec.source;
  const join = s?.join;
  const canCreate =
    join?.kind === "match" &&
    join.conditions.length === 1 &&
    join.conditions[0]!.source.kind === "property";

  if (!relations.length)
    return (
      <Clause label="Link">
        <p className="dops-note">
          This database has no relation yet. Add a relation property first, then link rows here.
        </p>
      </Clause>
    );

  return (
    <>
      <Clause label="Link">
        <PropertySelect
          properties={relations}
          value={assignment?.propertyId ?? ""}
          placeholder="Choose a relation"
          onChange={(id) => {
            const relation = relations.find((r) => r.id === id);
            if (relation) onRelation(relation);
          }}
        />
        {source && s?.databaseId ? (
          <>
            <Word>to the row in</Word>
            <DbChip title={source.title} icon={source.icon} />
            <FilterButton
              properties={source.properties}
              filter={s.filter}
              onChange={(filter) => patchSource({ filter })}
              everything="Any row"
            />
          </>
        ) : null}
      </Clause>
      {source && s?.databaseId ? (
        <>
          <Clause label="Where">
            <JoinEditor
              spec={spec}
              target={target}
              source={source}
              relations={[]}
              allowRelation={false}
              patchSource={patchSource}
            />
          </Clause>
          <Clause label="Existing links">
            <Select
              className="dops-select"
              value={assignment?.write ?? "overwrite"}
              onValueChange={(v) => setWrite(v as WriteMode)}
              options={[
                { value: "overwrite", label: "Replace them" },
                { value: "append", label: "Keep them and add the match" },
                { value: "fill_empty", label: "Only link rows with no links yet" },
              ]}
            />
          </Clause>
          <Clause label="If several match">
            <Select
              className="dops-select"
              value={s.multiple}
              onValueChange={(v) => patchSource({ multiple: v as "first" })}
              options={[
                { value: "first", label: "Link the first match" },
                { value: "combine", label: "Link all of them" },
                { value: "skip", label: "Leave the row unlinked" },
              ]}
            />
          </Clause>
          <Clause label="If none match">
            <Select
              className="dops-select"
              value={s.createMissing && canCreate ? "create" : "leave"}
              onValueChange={(v) => patchSource({ createMissing: v === "create" })}
              options={[
                { value: "leave", label: "Leave the row unlinked" },
                ...(canCreate
                  ? [{ value: "create", label: `Create the row in ${source.title} and link it` }]
                  : []),
              ]}
            />
          </Clause>
        </>
      ) : null}
    </>
  );
}

function valueKinds(mode: DataOpsMode, prop: PropertyDTO | undefined, sourceDb: string | null) {
  const out: { value: ValueRef["kind"]; label: string }[] = [];
  if (mode === "fill") {
    out.push({ value: "source", label: "its match’s" });
    if (prop?.type === "relation" && prop.config?.targetDatabaseId === sourceDb)
      out.push({ value: "link", label: "a link to the match" });
  }
  out.push({ value: "constant", label: "a value" });
  if (mode === "update") out.push({ value: "target", label: "the value of" });
  out.push({ value: "formula", label: "a formula" });
  if (mode === "update" && prop && TEXTUAL.has(prop.type))
    out.push({ value: "replace", label: "the text, replacing" });
  out.push({ value: "clear", label: "empty" });
  return out;
}

function freshValue(kind: ValueRef["kind"], prop: PropertyDTO | undefined): ValueRef {
  switch (kind) {
    case "source":
      return { kind, propertyId: "" };
    case "target":
      return { kind, propertyId: "" };
    case "formula":
      return { kind, expression: "" };
    case "replace":
      return { kind, find: "", replace: "", matchCase: false };
    case "constant":
      return prop ? constantAssignment(prop).value : { kind, value: null };
    default:
      return { kind } as ValueRef;
  }
}

function AssignmentRow({
  assignment: a,
  mode,
  target,
  source,
  combining,
  taken,
  onChange,
  onRemove,
}: {
  assignment: Assignment;
  mode: DataOpsMode;
  target: PropertyDTO[];
  source: SourceInfo | null;
  combining: boolean;
  taken: string[];
  onChange: (next: Assignment) => void;
  onRemove?: () => void;
}) {
  const prop = target.find((p) => p.id === a.propertyId);
  const choices = target.filter((p) => writable(p) && !taken.includes(p.id));
  const v = a.value;
  const kinds = valueKinds(mode, prop, source?.id ?? null);

  return (
    <div className="dops-assignment">
      <PropertySelect
        properties={choices}
        value={a.propertyId}
        placeholder="Property"
        onChange={(id) => {
          const next = target.find((p) => p.id === id);
          const allowed = valueKinds(mode, next, source?.id ?? null).some(
            (k) => k.value === v.kind,
          );
          let value =
            allowed && v.kind !== "constant"
              ? v
              : freshValue(allowed ? v.kind : kinds[0]!.value, next);
          if (value.kind === "source" && !value.propertyId && next && source) {
            const same = source.properties.find(
              (p) => p.name.toLowerCase() === next.name.toLowerCase(),
            );
            if (same) value = { kind: "source", propertyId: same.id };
          }
          onChange({
            ...a,
            propertyId: id,
            value,
            write: a.write === "append" && next && !LISTS.has(next.type) ? "overwrite" : a.write,
          });
        }}
      />
      <Word>to</Word>
      <Select
        className="dops-select"
        value={v.kind}
        onValueChange={(kind) =>
          onChange({ ...a, value: freshValue(kind as ValueRef["kind"], prop) })
        }
        options={kinds}
      />
      {v.kind === "source" && source ? (
        <PropertySelect
          properties={source.properties.filter(keyable)}
          value={v.propertyId}
          placeholder={`${source.title} property`}
          onChange={(id) => onChange({ ...a, value: { kind: "source", propertyId: id } })}
        />
      ) : null}
      {v.kind === "target" ? (
        <PropertySelect
          properties={target.filter((p) => p.id !== a.propertyId && keyable(p))}
          value={v.propertyId}
          placeholder="Property"
          onChange={(id) => onChange({ ...a, value: { kind: "target", propertyId: id } })}
        />
      ) : null}
      {v.kind === "formula" ? (
        <FormulaInput
          value={v.expression}
          placeholder={mode === "fill" ? 'prop("Match.Name")' : 'upper(prop("Name"))'}
          onChange={(expression) => onChange({ ...a, value: { kind: "formula", expression } })}
        />
      ) : null}
      {v.kind === "constant" && prop ? (
        <div className="dops-value">
          <PropertyCell
            property={prop}
            row={PRESET_ROW}
            value={v.value}
            variant="field"
            onChange={(value) => onChange({ ...a, value: { kind: "constant", value } })}
          />
        </div>
      ) : null}
      {v.kind === "replace" ? (
        <>
          <Input
            aria-label="Find"
            className="dops-input h-7"
            placeholder="Find"
            value={v.find}
            onChange={(e) => onChange({ ...a, value: { ...v, find: e.target.value } })}
          />
          <Word>with</Word>
          <Input
            aria-label="Replace with"
            className="dops-input h-7"
            placeholder="Replace with"
            value={v.replace}
            onChange={(e) => onChange({ ...a, value: { ...v, replace: e.target.value } })}
          />
          <label className="dops-check">
            <Checkbox
              checked={!!v.matchCase}
              onCheckedChange={(matchCase) => onChange({ ...a, value: { ...v, matchCase } })}
            />
            Match case
          </label>
        </>
      ) : null}
      {combining && (v.kind === "source" || v.kind === "formula" || v.kind === "link") ? (
        <Select
          className="dops-select"
          value={a.combine ?? ""}
          placeholder="Combined as"
          onValueChange={(combine) => onChange({ ...a, combine: combine as CombineMode })}
          options={COMBINE_OPTIONS}
        />
      ) : null}
      {v.kind !== "clear" && v.kind !== "replace" ? (
        <Select
          className="dops-select dops-write"
          value={a.write}
          onValueChange={(write) => onChange({ ...a, write: write as WriteMode })}
          options={[
            { value: "overwrite", label: "overwriting" },
            { value: "fill_empty", label: "only if empty" },
            ...(prop && LISTS.has(prop.type)
              ? [{ value: "append", label: "adding to existing" }]
              : []),
          ]}
        />
      ) : null}
      {onRemove ? <RemoveButton label="Remove this property" onClick={onRemove} /> : null}
    </div>
  );
}

function SaveButton({
  databaseId,
  spec,
  mode,
  editing,
  disabled,
  onSaved,
}: {
  databaseId: string;
  spec: OperationSpec;
  mode: DataOpsMode;
  editing: SavedOperationDTO | null;
  disabled: boolean;
  onSaved: (op: SavedOperationDTO) => void;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(editing?.name ?? "");
  const [auto, setAuto] = useState(!!editing?.automationId);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(editing?.name ?? "");
    setAuto(!!editing?.automationId);
  }, [editing]);

  const save = async () => {
    const title = name.trim() || TITLES[mode].title;
    setBusy(true);
    try {
      let op = editing
        ? (await updateOperation(databaseId, editing.id, { name: title, spec })).operation
        : (await saveOperation(databaseId, title, spec)).operation;
      if (auto && !op.automationId) {
        const keys =
          spec.source?.join.kind === "match"
            ? spec.source.join.conditions
                .map((c) => (c.target.kind === "property" ? c.target.propertyId : null))
                .filter((id): id is string => !!id)
            : spec.source?.join.kind === "relation"
              ? [spec.source.join.propertyId]
              : [];
        const { automation } = await createAutomation(databaseId, {
          name: `Run “${title}”`.slice(0, 80),
          triggers: [
            { type: "page_added" },
            ...[...new Set(keys)].slice(0, 4).map((propertyId) => ({
              type: "property_edited" as const,
              propertyId,
            })),
          ],
          filter: null,
          actions: [{ type: "run_operation", operationId: op.id }],
        });
        op = { ...op, automationId: automation.id };
      } else if (!auto && op.automationId) {
        await deleteAutomation(databaseId, op.automationId);
        op = { ...op, automationId: null };
      }
      onSaved(op);
      setOpen(false);
      toast(auto ? "Saved. It will run on new and edited rows." : "Saved");
    } catch (e) {
      toast(messageOf(e, "Could not save it"), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="subtle"
          disabled={disabled}
          className="data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-primary)]"
        >
          {editing ? "Save changes" : "Save"}
          <ChevronDown size={14} className="text-[var(--text-tertiary)]" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" className="w-[320px] max-w-[calc(100vw-24px)] p-3">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-[14px] font-medium text-[var(--text-primary)]">
            Name
            <Input
              autoFocus
              value={name}
              maxLength={80}
              placeholder={TITLES[mode].title}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && !busy) void save();
              }}
            />
          </label>
          <label className="dops-check items-start">
            <Checkbox checked={auto} onCheckedChange={setAuto} className="mt-0.5" />
            <span className="min-w-0">
              <span className="block text-[14px] font-medium leading-[20px] text-[var(--text-primary)]">
                Run automatically
              </span>
              <span className="mt-0.5 block text-[12px] leading-[16px] text-[var(--text-secondary)] [text-wrap:pretty]">
                Whenever a row is added, or a property it matches on changes. Uses an automation.
              </span>
            </span>
          </label>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {editing ? "Save changes" : "Save operation"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SavedMenu({
  saved,
  onLoad,
  onRun,
  onDelete,
  onUndo,
}: {
  saved: { canEdit: boolean; operations: SavedOperationDTO[]; runs: RunDTO[] } | null;
  onLoad: (op: SavedOperationDTO) => void;
  onRun: (op: SavedOperationDTO) => void;
  onDelete: (op: SavedOperationDTO) => void;
  onUndo: (run: RunDTO) => void;
}) {
  const confirm = useConfirm();
  const ops = saved?.operations ?? [];
  const runs = (saved?.runs ?? []).filter((r) => r.status !== "running");
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" className="dops-saved">
          <History size={14} aria-hidden />
          Saved
          {ops.length ? <span className="dops-tab-count">{ops.length}</span> : null}
          <ChevronDown size={14} className="text-[var(--text-tertiary)]" aria-hidden />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[300px]">
        <MenuLabel>Saved operations</MenuLabel>
        {ops.length ? (
          ops.map((op) => (
            <MenuSub key={op.id}>
              <MenuSubTrigger icon={op.automationId ? <Zap size={15} /> : <PlayCircle size={15} />}>
                {op.name}
              </MenuSubTrigger>
              <MenuSubContent className="w-[220px]">
                <MenuItem
                  icon={<PlayCircle size={15} />}
                  disabled={!saved?.canEdit}
                  onSelect={() => onRun(op)}
                >
                  Run now
                </MenuItem>
                <MenuItem icon={<SquarePen size={15} />} onSelect={() => onLoad(op)}>
                  Open and edit
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  icon={<Trash2 size={15} />}
                  destructive
                  disabled={!saved?.canEdit}
                  onSelect={() => onDelete(op)}
                >
                  Delete
                </MenuItem>
              </MenuSubContent>
            </MenuSub>
          ))
        ) : (
          <p className="px-2 pb-1.5 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
            Nothing saved yet. Build an operation, then choose Save to run it again later.
          </p>
        )}
        {runs.length ? (
          <>
            <MenuSeparator />
            <MenuLabel>Recent runs</MenuLabel>
            {runs.slice(0, 5).map((r) => (
              <MenuItem
                key={r.id}
                icon={r.status === "done" ? <RotateCcw size={15} /> : <History size={15} />}
                disabled={r.status !== "done" || !saved?.canEdit}
                description={
                  <span className="tabular-nums">
                    {relativeTime(r.createdAt)}
                    {r.status === "done" && saved?.canEdit ? " · Select to undo" : ""}
                  </span>
                }
                onSelect={async () => {
                  if (
                    await confirm({
                      title: `Undo “${r.summary}”?`,
                      description: "Cells edited since then are left as they are.",
                      confirmLabel: "Undo",
                      destructive: false,
                    })
                  )
                    onUndo(r);
                }}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="min-w-0 truncate">{r.summary}</span>
                  {r.status === "failed" ? (
                    <Chip size="sm" color="red" className="shrink-0">
                      Failed
                    </Chip>
                  ) : r.status === "reverted" ? (
                    <Chip size="sm" color="gray" className="shrink-0">
                      Undone
                    </Chip>
                  ) : null}
                </span>
              </MenuItem>
            ))}
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}

export default DataOpsDialog;
