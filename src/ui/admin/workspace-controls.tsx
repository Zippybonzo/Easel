"use client";

import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Input, Select } from "@/ui/inputs";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Section } from "./common";
import { ConfirmDialog, adminLabelClass, useAdminAction } from "./confirm";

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
  const formId = useId();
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
  const [saving, setSaving] = useState<null | "names" | "quotas">(null);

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
        setFormError(`${f.label} must be a number, zero or more.`);
        return;
      }
      body[f.key] = Math.round(n * (f.unit ?? 1));
    }
    setSaving("quotas");
    try {
      await act(
        () => api(`/api/admin/workspaces/${id}/quotas`, { method: "PUT", json: body }),
        "Quotas saved",
      );
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not save the quotas. Try again.");
    } finally {
      setSaving(null);
    }
  };

  const saveNames = async () => {
    setSaving("names");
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
    } catch {
      // useAdminAction has already shown the error.
    } finally {
      setSaving(null);
    }
  };

  return (
    <>
      <Section title="Details">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void saveNames();
          }}
        >
          <div className="w-full sm:w-[240px]">
            <label htmlFor={`${formId}-name`} className={adminLabelClass}>
              Name
            </label>
            <Input
              id={`${formId}-name`}
              value={nextName}
              onChange={(e) => setNextName(e.target.value)}
            />
          </div>
          <div className="w-full sm:w-[200px]">
            <label htmlFor={`${formId}-slug`} className={adminLabelClass}>
              Address
            </label>
            <Input
              id={`${formId}-slug`}
              value={nextSlug}
              onChange={(e) => setNextSlug(e.target.value.toLowerCase())}
              spellCheck={false}
              autoCapitalize="off"
              className="font-mono"
            />
          </div>
          <Button
            type="submit"
            variant="outline"
            loading={saving === "names"}
            disabled={
              (nextName === name && nextSlug === slug) || !nextName.trim() || !nextSlug.trim()
            }
          >
            Save
          </Button>
        </form>
      </Section>

      <Section title="Quotas">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveQuotas();
          }}
        >
          <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            {FIELDS.map((f) => (
              <div key={f.key} className="min-w-0">
                <label htmlFor={`${formId}-${f.key}`} className={adminLabelClass}>
                  {f.label}
                  {f.suffix ? (
                    <span className="ml-1 font-normal text-[var(--text-tertiary)]">{f.suffix}</span>
                  ) : null}
                </label>
                <Input
                  id={`${formId}-${f.key}`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={values[f.key]}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                  className="tabular-nums"
                />
              </div>
            ))}
          </div>
          {formError ? (
            <p role="alert" className="mt-2 text-[12px] text-[var(--danger)]">
              {formError}
            </p>
          ) : null}
          <div className="mt-4">
            <Button type="submit" variant="primary" loading={saving === "quotas"}>
              Save quotas
            </Button>
          </div>
        </form>
      </Section>

      <Section title="Actions">
        <div className="flex flex-wrap gap-2">
          {status !== "deleted" ? (
            <Button
              variant="outline"
              onClick={() => setDialog("inspect")}
              disabled={!members.length}
            >
              Inspect as…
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
        {isDefault ? (
          <p className="mt-3 text-[13px] text-[var(--text-secondary)]">
            This is the default workspace, so it cannot be suspended or deleted.
          </p>
        ) : null}
        {status === "deleted" && purgeAfter ? (
          <p className="mt-3 text-[13px] text-[var(--text-secondary)]">
            Its data is permanently removed after{" "}
            <time dateTime={purgeAfter} className="tabular-nums">
              {purgeAfter.slice(0, 10)}
            </time>
            .
          </p>
        ) : null}
      </Section>

      <ConfirmDialog
        open={dialog === "suspend"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Suspend “${name}”?`}
        description="Members lose access to everything in it until it is restored."
        confirmLabel="Suspend workspace"
        destructive
        reasonLabel="Reason"
        onConfirm={setStatus("suspend")}
      />
      <ConfirmDialog
        open={dialog === "restore"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Restore “${name}”?`}
        description="Members get their access back straight away."
        confirmLabel="Restore workspace"
        onConfirm={setStatus("restore")}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Delete “${name}”?`}
        description="Members lose access now. All data is permanently removed after 30 days; until then you can restore it."
        confirmLabel="Delete workspace"
        destructive
        reasonLabel="Reason"
        onConfirm={setStatus("delete")}
      />
      <ConfirmDialog
        open={dialog === "undelete"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Restore “${name}” from deletion?`}
        confirmLabel="Restore workspace"
        onConfirm={setStatus("undelete")}
      />
      <ConfirmDialog
        open={dialog === "inspect"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Inspect as a member?"
        description="Read-only for 30 minutes. The workspace’s owners can see that you did this and why."
        confirmLabel="Start inspecting"
        reasonLabel="Reason"
        minReason={10}
        confirmDisabled={!subject}
        onConfirm={async (reason) => {
          const res = await api<{ redirect: string }>("/api/admin/inspect", {
            method: "POST",
            json: { workspaceId: id, subjectUserId: subject, reason },
          });
          router.push(res.redirect);
        }}
      >
        <div className="mb-3">
          <span id={`${formId}-member`} className={adminLabelClass}>
            Member
          </span>
          <div role="group" aria-labelledby={`${formId}-member`}>
            <Select
              value={subject}
              onValueChange={setSubject}
              placeholder="Choose a member"
              className="h-8 w-full justify-between bg-[var(--bg-input)] shadow-[inset_0_0_0_1px_var(--border)]"
              options={members.map((m) => ({
                value: m.user_id,
                label: `${m.global_name ? `${m.global_name} (${m.username})` : m.username} · ${m.role}`,
              }))}
            />
          </div>
        </div>
      </ConfirmDialog>
    </>
  );
}
