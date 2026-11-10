"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Icon } from "@/ui/icon";
import { Database, FileSpreadsheet, Link2, Sheet, Upload } from "@/ui/icons";
import { Checkbox, Input, Select, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useMemo, useRef, useState } from "react";
import { headerNames, parseDelimited } from "../csv";
import { inferType } from "../infer";
import type { BaseField, FieldType } from "../types";
import { STORED_TYPES } from "../types";
import { basePatch, basePost } from "./api";
import { useBase } from "./context";
import { FIELD_META } from "./meta";

type Source = "file" | "paste" | "gsheet" | "url" | "database";
type Parsed = { name: string; rows: string[][] };
type Column = {
  include: boolean;
  name: string;
  type: FieldType;
  target: string | null;
  options?: string[];
  precision?: number;
  includeTime?: boolean;
};

const CHUNK = 2000;
const MAX_FILE = 200 * 1024 * 1024;
const IMPORTABLE: FieldType[] = [
  "text",
  "long_text",
  "number",
  "currency",
  "percent",
  "checkbox",
  "single_select",
  "multi_select",
  "date",
  "email",
  "url",
  "phone",
  "rating",
];

const tabClass = (on: boolean) =>
  cn(
    "easel-hover flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[13px]",
    on
      ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
  );

export function ImportDialog({
  mode,
  tableId,
  onClose,
  onDone,
}: {
  mode: "new" | "existing";
  tableId: string | null;
  onClose: () => void;
  onDone: (tableId: string | null) => void;
}) {
  const { baseId, fieldsOf, table, setSchema, canManage, refresh } = useBase();
  const { toast } = useToast();
  const [source, setSource] = useState<Source>("file");
  const [sheets, setSheets] = useState<Parsed[] | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [allSheets, setAllSheets] = useState(false);
  const [hasHeader, setHasHeader] = useState(true);
  const [columns, setColumns] = useState<Column[]>([]);
  const [tableName, setTableName] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [pasted, setPasted] = useState("");
  const [link, setLink] = useState("");
  const [databases, setDatabases] = useState<{ id: string; title: string }[] | null>(null);
  const [keyField, setKeyField] = useState<string | null>(null);
  const [syncHours, setSyncHours] = useState<number | null>(null);
  const [remote, setRemote] = useState<{
    kind: "gsheet" | "csv_url" | "json_url";
    url: string;
  } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const existing = tableId
    ? fieldsOf(tableId).filter(
        (f) => STORED_TYPES.has(f.type) && f.type !== "attachment" && f.type !== "user",
      )
    : [];

  const sheet = sheets?.[sheetIndex] ?? null;
  const header = useMemo(
    () =>
      sheet
        ? hasHeader
          ? headerNames(sheet.rows[0] ?? [])
          : (sheet.rows[0] ?? []).map((_, i) => `Column ${i + 1}`)
        : [],
    [sheet, hasHeader],
  );
  const body = useMemo(
    () => (sheet ? (hasHeader ? sheet.rows.slice(1) : sheet.rows) : []),
    [sheet, hasHeader],
  );

  const analyse = (parsed: Parsed[], index = 0, header0 = hasHeader) => {
    setSheets(parsed);
    setSheetIndex(index);
    const s = parsed[index];
    if (!s) return;
    const names = header0
      ? headerNames(s.rows[0] ?? [])
      : (s.rows[0] ?? []).map((_, i) => `Column ${i + 1}`);
    const rows = header0 ? s.rows.slice(1) : s.rows;
    setTableName((t) => t || s.name);
    setColumns(
      names.slice(0, 90).map((name, c) => {
        const inferred = inferType(rows.slice(0, 500).map((r) => r[c] ?? ""));
        const match = existing.find((f) => f.name.toLowerCase() === name.toLowerCase());
        return {
          include: mode === "new" || !!match,
          name,
          type:
            c === 0 &&
            mode === "new" &&
            !["text", "number", "date", "email", "url", "phone", "long_text"].includes(
              inferred.type,
            )
              ? "text"
              : inferred.type,
          target: match?.id ?? null,
          options: inferred.options,
          precision: inferred.precision,
          includeTime: inferred.includeTime,
        };
      }),
    );
  };

  const readFile = async (file: File) => {
    if (file.size > MAX_FILE) {
      toast("That file is larger than 200 MB", { tone: "error" });
      return;
    }
    setBusy(true);
    try {
      const base = file.name.replace(/\.[^.]+$/, "");
      if (/\.xlsx$/i.test(file.name)) {
        const { readXlsx } = await import("../xlsx");
        const book = await readXlsx(await file.arrayBuffer());
        const usable = book.filter((s) => s.rows.length);
        if (!usable.length) throw new Error("That workbook has no data");
        analyse(usable.map((s) => ({ name: usable.length > 1 ? s.name : base, rows: s.rows })));
      } else {
        const text = await file.text();
        analyse([
          { name: base, rows: parseDelimited(text, /\.tsv$/i.test(file.name) ? "\t" : undefined) },
        ]);
      }
    } catch (e) {
      toast((e as Error).message || "Could not read that file", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const fetchRemote = async (kind: "gsheet" | "csv_url" | "json_url", url: string) => {
    setBusy(true);
    try {
      const res = await basePost<{ rows: string[][] }>(`/api/bases/${baseId}/fetch-source`, {
        kind,
        url,
      });
      setRemote({ kind, url });
      analyse([{ name: kind === "gsheet" ? "Google Sheet" : "Imported data", rows: res.rows }]);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const fetchDatabase = async (id: string, title: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/databases/${id}/export.csv`, {
        headers: { accept: "text/csv" },
      });
      if (!res.ok) throw new Error("Could not read that database");
      analyse([{ name: title, rows: parseDelimited(await res.text()) }]);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const createFields = async (
    targetTable: string,
    cols: Column[],
    primaryFieldId: string | null,
  ) => {
    const ids: (string | null)[] = [];
    for (const [i, col] of cols.entries()) {
      if (!col.include) {
        ids.push(null);
        continue;
      }
      if (col.target) {
        ids.push(col.target);
        continue;
      }
      const colors = [
        "blue",
        "green",
        "orange",
        "purple",
        "pink",
        "yellow",
        "red",
        "brown",
        "gray",
      ];
      const config: Record<string, unknown> = {};
      if (col.options && (col.type === "single_select" || col.type === "multi_select"))
        config.options = col.options.slice(0, 200).map((name, k) => ({
          id: `o${k}${Date.now().toString(36)}`,
          name,
          color: colors[k % colors.length],
        }));
      if (col.precision !== undefined && ["number", "currency", "percent"].includes(col.type))
        config.precision = col.precision;
      if (col.type === "date") config.includeTime = !!col.includeTime;
      if (i === 0 && primaryFieldId && mode === "new") {
        const res = await basePatch<{ field: BaseField; schema: never }>(
          `/api/bases/${baseId}/fields/${primaryFieldId}`,
          { name: col.name, type: col.type, config },
        );
        setSchema(res.schema);
        ids.push(primaryFieldId);
        continue;
      }
      const res = await basePost<{ field: BaseField; schema: never }>(
        `/api/bases/${baseId}/tables/${targetTable}/fields`,
        { name: col.name, type: col.type, config },
      );
      setSchema(res.schema);
      ids.push(res.field.id);
    }
    return ids;
  };

  const upload = async (
    targetTable: string,
    ids: (string | null)[],
    rows: string[][],
    totalSoFar: number,
    grand: number,
  ) => {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      const res = await basePost<{ errors: string[] }>(
        `/api/bases/${baseId}/tables/${targetTable}/import`,
        {
          columns: ids,
          rows: chunk.map((r) => ids.map((_, c) => r[c] ?? "")),
          keyFieldId: keyField,
          final: i + CHUNK >= rows.length,
        },
      );
      if (res.errors?.length && i === 0) toast(res.errors[0]!, { tone: "error" });
      setProgress({ done: totalSoFar + Math.min(rows.length, i + CHUNK), total: grand });
    }
  };

  const run = async () => {
    if (!sheets || !sheet) return;
    setBusy(true);
    try {
      let target = tableId;
      if (mode === "new") {
        const list = allSheets ? sheets : [sheet];
        const grand = list.reduce(
          (n, s) => n + Math.max(0, s.rows.length - (hasHeader ? 1 : 0)),
          0,
        );
        let done = 0;
        for (const [k, s] of list.entries()) {
          const created = await basePost<{
            tableId: string;
            primaryFieldId: string;
            schema: never;
          }>(`/api/bases/${baseId}/tables`, {
            name: list.length > 1 ? s.name : tableName || s.name,
          });
          setSchema(created.schema);
          let cols = columns;
          if (k > 0 || list.length > 1) {
            const names = hasHeader
              ? headerNames(s.rows[0] ?? [])
              : (s.rows[0] ?? []).map((_, i) => `Column ${i + 1}`);
            const rows = hasHeader ? s.rows.slice(1) : s.rows;
            cols = names.slice(0, 90).map((name, c) => {
              const inf = inferType(rows.slice(0, 500).map((r) => r[c] ?? ""));
              return {
                include: true,
                name,
                type: c === 0 && !["text", "number", "date"].includes(inf.type) ? "text" : inf.type,
                target: null,
                options: inf.options,
                precision: inf.precision,
                includeTime: inf.includeTime,
              };
            });
          }
          const ids = await createFields(created.tableId, cols, created.primaryFieldId);
          const rows = hasHeader ? s.rows.slice(1) : s.rows;
          await upload(created.tableId, ids, rows, done, grand);
          done += rows.length;
          target = created.tableId;
          if (remote && syncHours !== null && k === 0) await saveSync(created.tableId, cols, ids);
        }
      } else if (target) {
        const ids = columns.map((c) => (c.include ? c.target : null));
        if (!ids.some(Boolean)) throw new Error("Map at least one column to a field");
        await upload(target, ids, body, 0, body.length);
        if (remote && syncHours !== null) await saveSync(target, columns, ids);
      }
      await refresh();
      toast("Import finished");
      onDone(target);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
      setBusy(false);
    }
  };

  const saveSync = async (target: string, cols: Column[], ids: (string | null)[]) => {
    if (!remote || !canManage) return;
    const mapping: Record<string, string> = {};
    cols.forEach((c, i) => {
      if (ids[i]) mapping[c.name] = ids[i]!;
    });
    await basePost(`/api/bases/${baseId}/syncs`, {
      tableId: target,
      kind: remote.kind,
      url: remote.url,
      mapping,
      keyFieldId: keyField && Object.values(mapping).includes(keyField) ? keyField : null,
      everyHours: syncHours,
    }).catch((e: Error) =>
      toast(`Imported, but the sync was not saved: ${e.message}`, { tone: "error" }),
    );
  };

  const preview = body.slice(0, 6);
  const included = columns.filter((c) => c.include).length;

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent maxWidth={880}>
        <DialogHeader
          title={
            mode === "new"
              ? "Import a table"
              : `Import into ${table(tableId ?? "")?.name ?? "table"}`
          }
          description={
            sheets
              ? `${body.length.toLocaleString()} rows · ${included} of ${columns.length} columns`
              : "Bring in data from a file, a spreadsheet, the web or another Easel database."
          }
        />
        <DialogBody className="min-h-[360px]">
          {!sheets ? (
            <>
              <div className="mb-4 flex flex-wrap gap-1">
                <button
                  type="button"
                  className={tabClass(source === "file")}
                  onClick={() => setSource("file")}
                >
                  <Upload size={14} /> File
                </button>
                <button
                  type="button"
                  className={tabClass(source === "paste")}
                  onClick={() => setSource("paste")}
                >
                  <Sheet size={14} /> Paste
                </button>
                <button
                  type="button"
                  className={tabClass(source === "gsheet")}
                  onClick={() => setSource("gsheet")}
                >
                  <FileSpreadsheet size={14} /> Google Sheets
                </button>
                <button
                  type="button"
                  className={tabClass(source === "url")}
                  onClick={() => setSource("url")}
                >
                  <Link2 size={14} /> From a URL
                </button>
                <button
                  type="button"
                  className={tabClass(source === "database")}
                  onClick={() => {
                    setSource("database");
                    if (!databases)
                      apiGet<{ databases: { id: string; title: string }[] }>("/api/databases")
                        .then((r) => setDatabases(r.databases))
                        .catch(() => setDatabases([]));
                  }}
                >
                  <Database size={14} /> Easel database
                </button>
              </div>
              {source === "file" ? (
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const f = e.dataTransfer.files[0];
                    if (f) void readFile(f);
                  }}
                  className="easel-hover flex h-[220px] w-full flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-[var(--border-strong)] text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <Upload size={22} className="text-[var(--text-tertiary)]" />
                  {busy ? "Reading…" : "Drop a .csv, .tsv or .xlsx file, or click to choose"}
                  <span className="text-[12px] text-[var(--text-tertiary)]">
                    Parsed in your browser and sent in chunks, so large files are fine
                  </span>
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".csv,.tsv,.txt,.xlsx,text/csv"
                    hidden
                    onChange={(e) => e.target.files?.[0] && void readFile(e.target.files[0])}
                  />
                </button>
              ) : null}
              {source === "paste" ? (
                <div className="flex flex-col gap-2">
                  <Textarea
                    rows={10}
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value)}
                    placeholder="Paste cells copied from a spreadsheet, or CSV text"
                    className="font-mono text-[12px]"
                  />
                  <Button
                    variant="primary"
                    className="self-end"
                    disabled={!pasted.trim()}
                    onClick={() => analyse([{ name: "Pasted data", rows: parseDelimited(pasted) }])}
                  >
                    Continue
                  </Button>
                </div>
              ) : null}
              {source === "gsheet" || source === "url" ? (
                <div className="flex flex-col gap-2">
                  <Input
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    placeholder={
                      source === "gsheet"
                        ? "https://docs.google.com/spreadsheets/d/…"
                        : "https://example.com/data.csv or .json"
                    }
                  />
                  <p className="text-[12px] text-[var(--text-tertiary)]">
                    {source === "gsheet"
                      ? "The sheet must be shared as “Anyone with the link can view”. The tab in the link is the one imported."
                      : "Public CSV or JSON (an array of objects) up to 8 MB."}
                  </p>
                  <Button
                    variant="primary"
                    className="self-end"
                    loading={busy}
                    disabled={!link.trim()}
                    onClick={() =>
                      void fetchRemote(
                        source === "gsheet"
                          ? "gsheet"
                          : /\.json(\?|$)/i.test(link)
                            ? "json_url"
                            : "csv_url",
                        link.trim(),
                      )
                    }
                  >
                    Fetch
                  </Button>
                </div>
              ) : null}
              {source === "database" ? (
                <div className="flex flex-col gap-0.5">
                  {databases === null ? (
                    <p className="text-[13px] text-[var(--text-tertiary)]">Loading databases…</p>
                  ) : null}
                  {databases?.length === 0 ? (
                    <p className="text-[13px] text-[var(--text-tertiary)]">
                      No databases you can open.
                    </p>
                  ) : null}
                  {databases?.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      disabled={busy}
                      onClick={() => void fetchDatabase(d.id, d.title)}
                      className="easel-hover flex h-[32px] items-center gap-2 rounded-[8px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
                    >
                      <Database size={14} className="text-[var(--text-tertiary)]" />{" "}
                      {d.title || "Untitled"}
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-3">
                {mode === "new" && !allSheets ? (
                  <label className="flex items-center gap-2 text-[13px]">
                    Table name
                    <Input
                      value={tableName}
                      onChange={(e) => setTableName(e.target.value)}
                      className="h-7 w-[200px]"
                    />
                  </label>
                ) : null}
                {sheets.length > 1 ? (
                  <>
                    <Select
                      value={String(sheetIndex)}
                      onValueChange={(v) => analyse(sheets, Number(v))}
                      options={sheets.map((s, i) => ({ value: String(i), label: s.name }))}
                      className="h-7 shadow-[inset_0_0_0_1px_var(--border)]"
                    />
                    {mode === "new" ? (
                      <label className="flex items-center gap-2 text-[13px]">
                        <Checkbox checked={allSheets} onCheckedChange={setAllSheets} /> Import every
                        sheet as its own table
                      </label>
                    ) : null}
                  </>
                ) : null}
                <label className="flex items-center gap-2 text-[13px]">
                  <Checkbox
                    checked={hasHeader}
                    onCheckedChange={(v) => {
                      setHasHeader(v);
                      analyse(sheets, sheetIndex, v);
                    }}
                  />
                  First row is the header
                </label>
              </div>
              {allSheets ? (
                <p className="text-[13px] text-[var(--text-secondary)]">
                  Every sheet becomes a table; field types are detected per sheet.
                </p>
              ) : (
                <div className="easel-scroll overflow-x-auto rounded-[10px] border border-[var(--border)]">
                  <table className="text-[13px]">
                    <thead>
                      <tr>
                        {columns.map((col, c) => (
                          <th
                            key={c}
                            className="min-w-[180px] border-b border-r border-[var(--border)] p-2 text-left align-top font-normal"
                          >
                            <label className="mb-1.5 flex items-center gap-1.5">
                              <Checkbox
                                checked={col.include}
                                onCheckedChange={(v) =>
                                  setColumns((cs) =>
                                    cs.map((x, i) => (i === c ? { ...x, include: v } : x)),
                                  )
                                }
                              />
                              <span className="truncate font-medium">{header[c]}</span>
                            </label>
                            {mode === "new" ? (
                              <Select
                                value={col.type}
                                onValueChange={(v) =>
                                  setColumns((cs) =>
                                    cs.map((x, i) =>
                                      i === c ? { ...x, type: v as FieldType } : x,
                                    ),
                                  )
                                }
                                options={IMPORTABLE.filter(
                                  (t) =>
                                    c > 0 ||
                                    [
                                      "text",
                                      "long_text",
                                      "number",
                                      "date",
                                      "email",
                                      "url",
                                      "phone",
                                    ].includes(t),
                                ).map((t) => ({
                                  value: t,
                                  label: FIELD_META[t].label,
                                  icon: <Icon name={FIELD_META[t].icon} size={13} />,
                                }))}
                                className="h-7 w-full shadow-[inset_0_0_0_1px_var(--border)]"
                              />
                            ) : (
                              <Select
                                value={col.target ?? "none"}
                                onValueChange={(v) =>
                                  setColumns((cs) =>
                                    cs.map((x, i) =>
                                      i === c
                                        ? {
                                            ...x,
                                            target: v === "none" ? null : v,
                                            include: v !== "none",
                                          }
                                        : x,
                                    ),
                                  )
                                }
                                options={[
                                  { value: "none", label: "Skip" },
                                  ...existing.map((f) => ({
                                    value: f.id,
                                    label: f.name,
                                    icon: <Icon name={FIELD_META[f.type].icon} size={13} />,
                                  })),
                                ]}
                                className="h-7 w-full shadow-[inset_0_0_0_1px_var(--border)]"
                              />
                            )}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.map((row, r) => (
                        <tr key={r}>
                          {columns.map((col, c) => (
                            <td
                              key={c}
                              className={cn(
                                "max-w-[240px] truncate border-b border-r border-[var(--border)] px-2 py-1.5",
                                !col.include && "text-[var(--text-tertiary)]",
                              )}
                            >
                              {row[c] ?? ""}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {mode === "existing" ? (
                <label className="flex items-center gap-2 text-[13px]">
                  Match existing records on
                  <Select
                    value={keyField ?? "none"}
                    onValueChange={(v) => setKeyField(v === "none" ? null : v)}
                    options={[
                      { value: "none", label: "Nothing (always add new records)" },
                      ...columns
                        .filter((c) => c.include && c.target)
                        .map((c) => ({
                          value: c.target!,
                          label: existing.find((f) => f.id === c.target)?.name ?? c.name,
                        })),
                    ]}
                    className="h-7 shadow-[inset_0_0_0_1px_var(--border)]"
                  />
                </label>
              ) : null}
              {remote && canManage ? (
                <label className="flex items-center gap-2 text-[13px]">
                  <Checkbox
                    checked={syncHours !== null}
                    onCheckedChange={(v) => setSyncHours(v ? 24 : null)}
                  />
                  Keep this table in sync with the source
                  {syncHours !== null ? (
                    <Select
                      value={String(syncHours)}
                      onValueChange={(v) => setSyncHours(Number(v))}
                      options={[1, 6, 12, 24, 168].map((h) => ({
                        value: String(h),
                        label:
                          h === 1 ? "every hour" : h === 168 ? "every week" : `every ${h} hours`,
                      }))}
                      className="h-7 shadow-[inset_0_0_0_1px_var(--border)]"
                    />
                  ) : null}
                </label>
              ) : null}
              {progress ? (
                <div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-hover)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-[width]"
                      style={{
                        width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                  <p className="mt-1 text-[12px] tabular-nums text-[var(--text-secondary)]">
                    {progress.done.toLocaleString()} of {progress.total.toLocaleString()} rows
                  </p>
                </div>
              ) : null}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          {sheets ? (
            <Button
              variant="subtle"
              disabled={busy}
              onClick={() => {
                setSheets(null);
                setColumns([]);
                setProgress(null);
                setRemote(null);
              }}
            >
              Back
            </Button>
          ) : null}
          <Button variant="subtle" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          {sheets ? (
            <Button
              variant="primary"
              loading={busy}
              disabled={!included && !allSheets}
              onClick={() => void run()}
            >
              Import{" "}
              {(allSheets
                ? sheets.reduce((n, s) => n + s.rows.length - (hasHeader ? 1 : 0), 0)
                : body.length
              ).toLocaleString()}{" "}
              rows
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
