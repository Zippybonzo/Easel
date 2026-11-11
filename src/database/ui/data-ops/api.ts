import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import type {
  Assignment,
  OperationSpec,
  PreviewResult,
  RunDTO,
  SavedOperationDTO,
} from "@/server/data-ops/spec";
import { propertyType } from "../../properties/registry";
import type { DatabaseDTO, PropertyDTO } from "../../types";

export type {
  Assignment,
  CombineMode,
  JoinCondition,
  KeyRef,
  MatchMode,
  MultipleMode,
  OperationSpec,
  PreviewResult,
  PreviewRow,
  RunDTO,
  SavedOperationDTO,
  ValueRef,
  WriteMode,
} from "@/server/data-ops/spec";

export type DataOpsMode = "fill" | "link" | "update";

export type OpenRequest = {
  databaseId: string;
  mode?: DataOpsMode;
  propertyId?: string;
  operationId?: string;
};

export const OPEN_EVENT = "easel:data-ops";

export function openDataOps(request: OpenRequest): void {
  window.dispatchEvent(new CustomEvent<OpenRequest>(OPEN_EVENT, { detail: request }));
}

export type SourceInfo = { id: string; title: string; icon?: unknown; properties: PropertyDTO[] };

const base = (databaseId: string) => `/api/databases/${databaseId}/operations`;

export const listOperations = (databaseId: string) =>
  apiGet<{ canEdit: boolean; operations: SavedOperationDTO[]; runs: RunDTO[] }>(base(databaseId));

export const previewOperation = (spec: OperationSpec) =>
  apiPost<{ preview: PreviewResult }>(`${base(spec.databaseId)}/preview`, { spec });

export const startRun = (
  databaseId: string,
  body: { spec?: OperationSpec; operationId?: string },
) => apiPost<{ run: RunDTO }>(`${base(databaseId)}/runs`, body);

export const stepRun = (databaseId: string, runId: string) =>
  apiPost<{ run: RunDTO }>(`${base(databaseId)}/runs/${runId}`, { action: "step" });

export const backgroundRun = (databaseId: string, runId: string) =>
  apiPost<{ run: RunDTO }>(`${base(databaseId)}/runs/${runId}`, { action: "background" });

export async function revertRun(
  databaseId: string,
  runId: string,
): Promise<{ run: RunDTO; skipped: number }> {
  let skipped = 0;
  for (let i = 0; i < 500; i++) {
    const res = await apiPost<{ run: RunDTO; done: boolean; skipped: number }>(
      `${base(databaseId)}/runs/${runId}`,
      { action: "revert" },
    );
    skipped += res.skipped;
    if (res.done) return { run: res.run, skipped };
  }
  throw new Error("Undo is taking too long. Try again in a moment.");
}

export const saveOperation = (databaseId: string, name: string, spec: OperationSpec) =>
  apiPost<{ operation: SavedOperationDTO }>(base(databaseId), { name, spec });

export const updateOperation = (
  databaseId: string,
  id: string,
  patch: { name?: string; spec?: OperationSpec },
) => apiPatch<{ operation: SavedOperationDTO }>(`${base(databaseId)}/${id}`, patch);

export const deleteOperation = (databaseId: string, id: string) =>
  apiDelete(`${base(databaseId)}/${id}`);

export async function loadSource(databaseId: string): Promise<SourceInfo> {
  const db = await apiGet<DatabaseDTO>(`/api/databases/${databaseId}`);
  return {
    id: databaseId,
    title: db.title || "Untitled",
    icon: db.icon,
    properties: db.properties,
  };
}

const COMPUTED = new Set([
  "formula",
  "rollup",
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
  "unique_id",
  "button",
  "verification",
  "files",
]);

export const writable = (p: PropertyDTO) => !COMPUTED.has(p.type);
export const keyable = (p: PropertyDTO) => p.type !== "button" && p.type !== "files";
export const TEXTUAL = new Set(["title", "text", "url", "email", "phone"]);
export const LISTS = new Set(["relation", "multi_select", "person"]);

export const modeOf = (spec: OperationSpec): DataOpsMode =>
  !spec.source ? "update" : spec.assignments.some((a) => a.value.kind === "link") ? "link" : "fill";

export const relationsTo = (properties: PropertyDTO[], databaseId?: string | null) =>
  properties.filter(
    (p) => p.type === "relation" && (!databaseId || p.config?.targetDatabaseId === databaseId),
  );

export function defaultMatchMode(prop: PropertyDTO | undefined) {
  if (!prop) return "ignore_case" as const;
  if (prop.type === "number" || prop.type === "unique_id") return "number" as const;
  if (["date", "created_time", "last_edited_time"].includes(prop.type)) return "date" as const;
  return "ignore_case" as const;
}

export function emptySource(databaseId = ""): NonNullable<OperationSpec["source"]> {
  return {
    databaseId,
    filter: null,
    multiple: "first",
    join: {
      kind: "match",
      conditions: [
        {
          target: { kind: "property", propertyId: "" },
          source: { kind: "property", propertyId: "" },
          mode: "ignore_case",
        },
      ],
    },
  };
}

export function constantAssignment(prop: PropertyDTO): Assignment {
  return {
    propertyId: prop.id,
    value: { kind: "constant", value: propertyType(prop.type).empty() },
    write: "overwrite",
  };
}

export function initialSpec(
  mode: DataOpsMode,
  database: DatabaseDTO,
  propertyId?: string,
): OperationSpec {
  const props = database.properties;
  const chosen = props.find((p) => p.id === propertyId);
  if (mode === "update") {
    const prop = chosen && writable(chosen) ? chosen : props.find(writable);
    return {
      databaseId: database.pageId,
      filter: null,
      source: null,
      assignments: prop
        ? [
            TEXTUAL.has(prop.type) && chosen
              ? {
                  propertyId: prop.id,
                  value: { kind: "replace", find: "", replace: "", matchCase: false },
                  write: "overwrite",
                }
              : constantAssignment(prop),
          ]
        : [],
    };
  }
  if (mode === "link") {
    const relation =
      chosen?.type === "relation" ? chosen : props.find((p) => p.type === "relation");
    const target = relation?.config?.targetDatabaseId ?? "";
    const key = props.find((p) => TEXTUAL.has(p.type) && p.type !== "title") ?? props[0];
    const source = emptySource(target);
    if (source.join.kind === "match" && key)
      source.join.conditions[0]!.target = { kind: "property", propertyId: key.id };
    return {
      databaseId: database.pageId,
      filter: null,
      source,
      assignments: relation
        ? [{ propertyId: relation.id, value: { kind: "link" }, write: "overwrite" }]
        : [],
    };
  }
  const prop = chosen && writable(chosen) ? chosen : undefined;
  return {
    databaseId: database.pageId,
    filter: null,
    source: emptySource(),
    assignments: prop
      ? [{ propertyId: prop.id, value: { kind: "source", propertyId: "" }, write: "overwrite" }]
      : [],
  };
}

/** What still has to be chosen before the operation can be previewed, in plain words. */
export function missingPiece(spec: OperationSpec, mode: DataOpsMode): string | null {
  if (mode !== "update") {
    if (!spec.source?.databaseId)
      return mode === "link" ? "Choose a relation to fill" : "Choose a database to match against";
    const join = spec.source.join;
    if (join.kind === "relation" && !join.propertyId) return "Choose a relation to match through";
    if (join.kind === "match")
      for (const c of join.conditions) {
        const empty = (ref: typeof c.target) =>
          ref.kind === "property" ? !ref.propertyId : !ref.expression.trim();
        if (empty(c.target) || empty(c.source)) return "Choose the properties to match on";
      }
  }
  if (!spec.assignments.length) return "Choose a property to set";
  for (const a of spec.assignments) {
    if (!a.propertyId) return "Choose a property to set";
    const v = a.value;
    if ((v.kind === "source" || v.kind === "target") && !v.propertyId)
      return "Choose where the value comes from";
    if (v.kind === "formula" && !v.expression.trim()) return "Write a formula";
    if (v.kind === "replace" && !v.find) return "Enter the text to find";
  }
  return null;
}

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
