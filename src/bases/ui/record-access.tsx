"use client";

import { ApiError, apiGet, apiPut } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Check, Lock } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useMemo, useState } from "react";
import type { RecordDTO } from "../types";
import { useBase } from "./context";

type Access = {
  mode: "off" | "hidden" | "comment";
  member: boolean;
  people: { id: string; name: string; avatarUrl: string | null }[];
};

const MODES = [
  { value: "off", label: "Anyone with the base" },
  { value: "hidden", label: "Only people added" },
  { value: "comment", label: "Others can only view" },
];

/**
 * Who can open or change one record (docs/permissions.md, "Restricted records"). Hidden: nobody
 * else finds it, not in a view, a count or a search. View only: everyone else reads it and can
 * suggest changes. Only the people added can change who they are.
 */
export function RecordAccessButton({
  tableId,
  record,
  onChanged,
}: {
  tableId: string;
  record: RecordDTO;
  onChanged: () => void;
}) {
  const { baseId, members } = useBase();
  const { user } = useWorkspace();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState<Access | null>(null);
  const [query, setQuery] = useState("");
  const path = `/api/bases/${baseId}/tables/${tableId}/records/${record.id}/access`;

  useEffect(() => {
    if (!open) return;
    apiGet<Access>(path)
      .then(setAccess)
      .catch(() => setAccess({ mode: "off", member: true, people: [] }));
  }, [open, path]);

  const ids = useMemo(() => new Set((access?.people ?? []).map((p) => p.id)), [access]);
  const editable = !access || access.mode === "off" || access.member;

  const save = async (mode: Access["mode"], people: string[]) => {
    const previous = access;
    try {
      const res = await apiPut<{ mode: Access["mode"]; members: string[] }>(path, {
        mode,
        members: people,
      });
      setAccess({
        mode: res.mode,
        member: res.mode === "off" || res.members.includes(user.id),
        people: res.members.map((id) => {
          const m = members.find((x) => x.id === id);
          return { id, name: m?.name ?? "Someone", avatarUrl: m?.avatarUrl ?? null };
        }),
      });
      onChanged();
    } catch (e) {
      setAccess(previous);
      toast(e instanceof ApiError ? e.message : "Couldn’t change who can open this record", {
        tone: "error",
      });
    }
  };

  const restricted = record.restricted;
  const candidates = members
    .filter((m) => !ids.has(m.id) && m.name.toLowerCase().includes(query.trim().toLowerCase()))
    .slice(0, 6);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip label={restricted ? "Restricted" : "Restrict access"}>
        <PopoverTrigger asChild>
          <Button
            size="icon"
            variant="subtle"
            aria-label={restricted ? "Restricted: change who can open it" : "Restrict access"}
            className={restricted ? "text-[var(--accent-text)]" : "text-[var(--text-tertiary)]"}
          >
            <Lock size={16} />
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-[320px] p-3">
        <div className="mb-2 text-[13px] font-medium">Who can open this record</div>
        <Select
          value={access?.mode ?? restricted?.mode ?? "off"}
          options={MODES}
          aria-label="Record access"
          disabled={!editable}
          onValueChange={(v) => void save(v as Access["mode"], [...ids])}
        />
        <p className="mt-2 text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
          {access?.mode === "hidden"
            ? "Nobody else sees it in any view, count or search, workspace owners included."
            : access?.mode === "comment"
              ? "Everyone else can read it and suggest changes; only the people below can edit it."
              : "Everyone who can open the base can open this record."}
        </p>
        {access && access.mode !== "off" ? (
          <div className="mt-3 flex flex-col gap-1">
            {access.people.map((p) => (
              <div key={p.id} className="flex items-center gap-2 py-0.5 text-[13px]">
                <Avatar name={p.name} src={p.avatarUrl} userId={p.id} size={20} />
                <span className="min-w-0 flex-1 truncate">
                  {p.id === user.id ? `${p.name} (you)` : p.name}
                </span>
                {editable && p.id !== user.id ? (
                  <button
                    type="button"
                    className="suggest-button"
                    onClick={() =>
                      void save(
                        access.mode,
                        [...ids].filter((id) => id !== p.id),
                      )
                    }
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            ))}
            {editable ? (
              <>
                <input
                  data-bare
                  className="mt-1 h-7 rounded-[6px] bg-[var(--bg-input)] px-2 text-[13px] shadow-[inset_0_0_0_1px_var(--border)] outline-none focus:shadow-[var(--shadow-focus)]"
                  placeholder="Add people…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query.trim()
                  ? candidates.map((m) => (
                      <button
                        type="button"
                        key={m.id}
                        className="easel-hover flex items-center gap-2 rounded-[6px] px-1 py-1 text-left text-[13px] hover:bg-[var(--bg-hover)]"
                        onClick={() => {
                          setQuery("");
                          void save(access.mode, [...ids, m.id]);
                        }}
                      >
                        <Avatar name={m.name} src={m.avatarUrl} userId={m.id} size={20} />
                        <span className="truncate">{m.name}</span>
                        <Check size={13} className="ml-auto opacity-0" />
                      </button>
                    ))
                  : null}
              </>
            ) : (
              <p className="text-[12px] text-[var(--text-tertiary)]">
                Only the people added can change who has access.
              </p>
            )}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
