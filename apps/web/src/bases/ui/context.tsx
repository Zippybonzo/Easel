"use client";

import { useWorkspace } from "@/ui/app/providers";

import { apiGet } from "@/lib/fetcher";
import type { SuggestionDTO } from "@/suggestions/types";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { BaseBundle, BaseField, BaseTable, BaseView } from "../types";

export type Member = { id: string; name: string; username: string; avatarUrl: string | null };

type Schema = Pick<BaseBundle, "tables" | "fields" | "views">;

type BaseContextValue = {
  bundle: BaseBundle;
  baseId: string;
  canEdit: boolean;
  canManage: boolean;
  members: Member[];
  memberById: Map<string, Member>;
  fieldsOf: (tableId: string) => BaseField[];
  table: (tableId: string) => BaseTable | undefined;
  viewsOf: (tableId: string) => BaseView[];
  /** Replace the schema with one returned by a structure call. */
  setSchema: (schema: Schema) => void;
  patchView: (view: BaseView) => void;
  refresh: () => Promise<void>;
  setBase: (patch: Partial<BaseBundle["base"]>) => void;
  /** Bumped whenever records change outside the grid (imports, automations). */
  dataVersion: number;
  bumpData: () => void;
  /**
   * Suggesting mode (docs/suggestions.md): record edits become suggestions, so cells take
   * edits (`canEdit` is on) while the structure, row order and views stay as they are.
   */
  suggesting?: boolean;
  /** Open suggestions on this base's records, by `tableId:recordId:fieldId`. */
  suggestions?: BaseSuggestions;
};

export type BaseSuggestions = {
  byCell: Map<string, SuggestionDTO[]>;
  removing: Map<string, SuggestionDTO[]>;
  all: SuggestionDTO[];
  canResolve: boolean;
  resolve: (id: string, action: "accept" | "reject") => Promise<void>;
};

/** Changes what the base context says for everything inside it (Suggesting mode). */
export function BaseOverride({
  patch,
  children,
}: {
  patch: Partial<BaseContextValue>;
  children: React.ReactNode;
}) {
  const outer = useBase();
  const value = useMemo(() => ({ ...outer, ...patch }), [outer, patch]);
  return <BaseContext.Provider value={value}>{children}</BaseContext.Provider>;
}

const BaseContext = createContext<BaseContextValue | null>(null);

export function useBase(): BaseContextValue {
  const value = useContext(BaseContext);
  if (!value) throw new Error("useBase must be used inside BaseProvider");
  return value;
}

let membersCache: { at: number; members: Member[] } | null = null;

export function useMembers(): Member[] {
  const [members, setMembers] = useState<Member[]>(membersCache?.members ?? []);
  useEffect(() => {
    if (membersCache && Date.now() - membersCache.at < 60_000) return;
    apiGet<{ users: (Member & { status?: string })[] }>("/api/members")
      .then((res) => {
        const list = (res.users ?? []).filter((m) => !m.status || m.status === "active");
        membersCache = { at: Date.now(), members: list };
        setMembers(list);
      })
      .catch(() => {});
  }, []);
  return members;
}

export function BaseProvider({
  initial,
  children,
}: { initial: BaseBundle; children: React.ReactNode }) {
  const [bundle, setBundle] = useState(initial);
  const [dataVersion, setDataVersion] = useState(0);
  const members = useMembers();
  const me = useWorkspace().user.id;
  const latest = useRef(bundle);
  latest.current = bundle;

  const refresh = useCallback(async () => {
    const next = await apiGet<BaseBundle>(`/api/bases/${initial.base.id}`);
    setBundle(next);
  }, [initial.base.id]);

  const value = useMemo<BaseContextValue>(() => {
    const memberById = new Map(members.map((m) => [m.id, m]));
    return {
      bundle,
      baseId: bundle.base.id,
      canEdit: bundle.access === "edit" || bundle.access === "manage",
      canManage: bundle.access === "manage",
      members,
      memberById,
      fieldsOf: (tableId) =>
        bundle.fields.filter((f) => f.tableId === tableId).sort((a, b) => a.position - b.position),
      table: (tableId) => bundle.tables.find((t) => t.id === tableId),
      viewsOf: (tableId) =>
        bundle.views
          .filter(
            (v) => v.tableId === tableId && (!v.config.personalFor || v.config.personalFor === me),
          )
          .sort((a, b) => a.position - b.position),
      setSchema: (schema) =>
        setBundle((b) => ({
          ...b,
          tables: schema.tables,
          fields: schema.fields,
          views: schema.views,
        })),
      patchView: (view) =>
        setBundle((b) => ({ ...b, views: b.views.map((v) => (v.id === view.id ? view : v)) })),
      refresh,
      setBase: (patch) => setBundle((b) => ({ ...b, base: { ...b.base, ...patch } })),
      dataVersion,
      bumpData: () => setDataVersion((v) => v + 1),
    };
  }, [bundle, members, refresh, dataVersion]);

  return <BaseContext.Provider value={value}>{children}</BaseContext.Provider>;
}
