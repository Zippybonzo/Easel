"use client";

import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Input } from "@/ui/inputs";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Section } from "./common";
import { ConfirmDialog, useAdminAction } from "./confirm";

export type Quotas = {
  storageBytes: number;
  perFileBytes: number;
  maxPages: number;
  maxMembers: number;
  maxGuests: number;
  guestInvitesPerDay: number;
  exportsPerDay: number;
  apiTokensPerUser: number;
};

export type MemberOption = {
  user_id: string;
  role: string;
  username: string;
  global_name: string | null;
};

const MB = 1024 ** 2;
const GB = 1024 ** 3;

const FIELDS: { key: keyof Quotas; label: string; unit?: number; suffix?: string }[] = [
  { key: "storageBytes", label: "Storage", unit: GB, suffix: "GB" },
  { key: "perFileBytes", label: "Largest file", unit: MB, suffix: "MB" },
  { key: "maxPages", label: "Pages" },
  { key: "maxMembers", label: "Members" },
  { key: "maxGuests", label: "Guests" },
  { key: "guestInvitesPerDay", label: "Guest invites per day" },
  { key: "exportsPerDay", label: "Exports per day" },
  { key: "apiTokensPerUser", label: "API tokens per person" },
];

export function WorkspaceControls({
  id,
  name,
  slug,
  status,
  isDefault,
  purgeAfter,
  quotas,
  members,
}: {
  id: string;
  name: string;
  slug: string;
  status: string;
  isDefault: boolean;
  purgeAfter: string | null;
  quotas: Quotas;
  members: MemberOption[];
}) {
  const act = useAdminAction();
  const router = useRouter();
  const [nextName, setNextName] = useState(name);
  const [nextSlug, setNextSlug] = useState(slug);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      FIELDS.map((f) => [f.key, String(f.unit ? quotas[f.key] / f.unit : quotas[f.key])]),
    ),
  );
  const [dialog, setDialog] = useState<
    null | "suspend" | "restore" | "delete" | "undelete" | "inspect"
  >(null);
  const [subject, setSubject] = useState(members[0]?.user_id ?? "");
  const [formError, setFormError] = useState<string | null>(null);

  const setStatus = (action: string) => async (reason: string) => {
    await act(
      () =>
        api(`/api/admin/workspaces/${id}/status`, {
          method: "POST",
          json: { action, reason: reason || undefined },
        }),
      "Workspace updated",
    );
  };

  const saveQuotas = async () => {
    setFormError(null);
    const body: Record<string, number> = {};
    for (const f of FIELDS) {
      const n = Number(values[f.key]);
      if (!Number.isFinite(n) || n < 0) {
        setFormError(`${f.label} must be a number`);
        return;
      }
      body[f.key] = Math.round(n * (f.unit ?? 1));
    }
    try {
      await act(
        () => api(`/api/admin/workspaces/${id}/quotas`, { method: "PUT", json: body }),
        "Quotas saved",
      );
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not save");
    }
  };

  const saveNames = async () => {
    try {
      await act(
        () =>
          api(`/api/admin/workspaces/${id}`, {
            method: "PATCH",
            json: {
              name: nextName !== name ? nextName : undefined,
              slug: nextSlug !== slug ? nextSlug : undefined,
            },
          }),
        "Workspace renamed",
      );
    } catch {}
  };

  return (
    <>
      <Section title="Details">
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium">Name</span>
            <Input
              value={nextName}
              onChange={(e) => setNextName(e.target.value)}
              className="w-[240px]"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium">Address</span>
            <Input
              value={nextSlug}
              onChange={(e) => setNextSlug(e.target.value.toLowerCase())}
              className="w-[200px] font-mono"
            />
          </label>
          <Button
            variant="outline"
            onClick={saveNames}
            disabled={(nextName === name && nextSlug === slug) || !nextName.trim()}
          >
            Save
          </Button>
        </div>
      </Section>

      <Section title="Quotas">
        <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
          {FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="mb-1 block text-[13px] font-medium">
                {f.label}
                {f.suffix ? (
                  <span className="ml-1 font-normal text-[var(--text-tertiary)]">{f.suffix}</span>
                ) : null}
              </span>
              <Input
                type="number"
                min={0}
                step="any"
                value={values[f.key]}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
              />
            </label>
          ))}
        </div>
        {formError ? <p className="mt-2 text-[13px] text-[var(--danger)]">{formError}</p> : null}
        <div className="mt-3">
          <Button variant="primary" onClick={saveQuotas}>
            Save quotas
          </Button>
        </div>
      </Section>

      <Section title="Actions">
        <div className="flex flex-wrap gap-2">
          {status !== "deleted" ? (
            <Button
              variant="outline"
              onClick={() => setDialog("inspect")}
              disabled={!members.length}
            >
              Inspect as...
            </Button>
          ) : null}
          {status === "active" && !isDefault ? (
            <Button variant="outline" onClick={() => setDialog("suspend")}>
              Suspend
            </Button>
          ) : null}
          {status === "suspended" ? (
            <Button variant="outline" onClick={() => setDialog("restore")}>
              Restore
            </Button>
          ) : null}
          {status !== "deleted" && !isDefault ? (
            <Button variant="danger" onClick={() => setDialog("delete")}>
              Delete workspace
            </Button>
          ) : null}
          {status === "deleted" && purgeAfter ? (
            <Button variant="outline" onClick={() => setDialog("undelete")}>
              Restore deleted workspace
            </Button>
          ) : null}
        </div>
        {status === "deleted" && purgeAfter ? (
          <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
            Its data is permanently removed after {purgeAfter.slice(0, 10)}.
          </p>
        ) : null}
      </Section>

      <ConfirmDialog
        open={dialog === "suspend"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Suspend workspace"
        description="Members lose access to everything in it until it is restored."
        confirmLabel="Suspend"
        destructive
        reasonLabel="Reason"
        onConfirm={setStatus("suspend")}
      />
      <ConfirmDialog
        open={dialog === "restore"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Restore workspace"
        confirmLabel="Restore"
        onConfirm={setStatus("restore")}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Delete workspace"
        description="Members lose access now. All data is permanently removed after 30 days; until then you can restore it."
        confirmLabel="Delete"
        destructive
        reasonLabel="Reason"
        onConfirm={setStatus("delete")}
      />
      <ConfirmDialog
        open={dialog === "undelete"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Restore deleted workspace"
        confirmLabel="Restore"
        onConfirm={setStatus("undelete")}
      />
      <ConfirmDialog
        open={dialog === "inspect"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Inspect as a member"
        description="Read-only for 30 minutes. The workspace's owners can see that you did this and why."
        confirmLabel="Start inspecting"
        reasonLabel="Reason (at least 10 characters)"
        minReason={10}
        onConfirm={async (reason) => {
          const res = await api<{ redirect: string }>("/api/admin/inspect", {
            method: "POST",
            json: { workspaceId: id, subjectUserId: subject, reason },
          });
          router.push(res.redirect);
        }}
      >
        <label className="mb-3 block">
          <span className="mb-1 block text-[13px] font-medium">Member</span>
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="h-8 w-full rounded-[6px] bg-[var(--bg-input)] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border)]"
          >
            {members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.global_name ? `${m.global_name} (${m.username})` : m.username} - {m.role}
              </option>
            ))}
          </select>
        </label>
      </ConfirmDialog>
    </>
  );
}
