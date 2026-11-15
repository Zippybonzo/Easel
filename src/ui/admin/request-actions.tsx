"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { ChevronDown, ChevronRight } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { useEffect, useId, useState } from "react";
import { ConfirmDialog, adminLabelClass } from "./confirm";
import { QuotaFields, type Quotas, parseQuotaValues, quotaValues } from "./quota-fields";

export type ReviewableRequest = {
  id: string;
  name: string;
  slug: string;
  guildName: string | null;
};

export type Approved = { workspaceId: string; slug: string; name: string };

/** Why an approval or a decline didn't go through, so the caller can react to it. */
export type ReviewError = {
  message: string;
  reason: "slug_taken" | "handled" | "other";
  status?: string;
};

export function reviewError(e: unknown): ReviewError {
  if (e instanceof ApiError) {
    const details = (e.details ?? {}) as { reason?: string; status?: string };
    return {
      message: e.message,
      reason:
        details.reason === "slug_taken"
          ? "slug_taken"
          : details.reason === "handled"
            ? "handled"
            : "other",
      status: details.status,
    };
  }
  return {
    message: "Couldn’t reach Easel. Check your connection and try again.",
    reason: "other",
  };
}

export const approveRequest = (
  id: string,
  body: { name?: string; slug?: string; quotas?: Quotas } = {},
) => apiPost<Approved>(`/api/admin/requests/${id}/approve`, body);

export const declineRequest = (id: string, note: string) =>
  apiPost(`/api/admin/requests/${id}/reject`, { note });

/** Asks for the short reason the requester will see, then declines. */
export function DeclineDialog({
  request,
  onOpenChange,
  onDeclined,
  onError,
}: {
  request: ReviewableRequest | null;
  onOpenChange: (open: boolean) => void;
  onDeclined: (request: ReviewableRequest) => void;
  onError?: (request: ReviewableRequest, error: ReviewError) => void;
}) {
  return (
    <ConfirmDialog
      open={!!request}
      onOpenChange={onOpenChange}
      title={request ? `Decline “${request.name}”?` : "Decline this request?"}
      description="The requester sees your reason in their notifications. They can ask again."
      confirmLabel="Decline request"
      destructive
      reasonLabel="Reason for the requester"
      reasonPlaceholder="For example: please ask your team’s owner to add you to the existing workspace."
      reasonHint="Kept in the audit log too. At least 3 characters."
      onConfirm={async (note) => {
        if (!request) return;
        try {
          await declineRequest(request.id, note);
        } catch (e) {
          const error = reviewError(e);
          onError?.(request, error);
          throw new Error(error.message);
        }
        onDeclined(request);
      }}
    />
  );
}

/**
 * Approval with changes: another name or address (checked as it is typed) and the limits the
 * workspace starts with, prefilled with the defaults.
 */
export function ApproveDialog({
  request,
  defaults,
  focusSlug,
  onOpenChange,
  onApproved,
  onError,
}: {
  request: ReviewableRequest | null;
  defaults: Quotas;
  focusSlug?: boolean;
  onOpenChange: (open: boolean) => void;
  onApproved: (request: ReviewableRequest, result: Approved) => void;
  onError?: (request: ReviewableRequest, error: ReviewError) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [values, setValues] = useState(() => quotaValues(defaults));
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [slugNote, setSlugNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!request) return;
    setName(request.name);
    setSlug(request.slug);
    setValues(quotaValues(defaults));
    setLimitsOpen(false);
  }, [request?.id]);

  useEffect(() => {
    if (!request || !slug) {
      setSlugNote(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      apiGet<{ available: boolean; reason?: string; message?: string }>(
        `/api/onboarding/slug?slug=${encodeURIComponent(slug)}`,
      )
        .then((res) => {
          if (!live) return;
          // Its own pending request holds the address it asked for; that one is fine.
          const own = !res.available && res.reason === "pending" && slug === request.slug;
          setSlugNote(
            res.available || own
              ? { ok: true, text: `Available at /w/${slug}` }
              : { ok: false, text: res.message ?? "That address is taken." },
          );
        })
        .catch(() => live && setSlugNote(null));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [slug, request?.id]);

  const changedQuotas = JSON.stringify(values) !== JSON.stringify(quotaValues(defaults));

  return (
    <ConfirmDialog
      open={!!request}
      onOpenChange={onOpenChange}
      title="Approve with changes"
      description={
        request?.guildName
          ? `Creates a workspace for the Discord server ${request.guildName}. The bot must still be in it.`
          : "Creates a workspace with the requester as its owner. People join it with invite links."
      }
      confirmLabel="Create workspace"
      confirmDisabled={!name.trim() || !slug.trim() || slugNote?.ok === false}
      onConfirm={async () => {
        if (!request) return;
        let quotas: Quotas | undefined;
        if (changedQuotas) {
          const parsed = parseQuotaValues(values);
          if ("error" in parsed) throw new Error(parsed.error);
          quotas = parsed.quotas;
        }
        try {
          const result = await approveRequest(request.id, {
            name: name.trim() !== request.name ? name.trim() : undefined,
            slug: slug !== request.slug ? slug : undefined,
            quotas,
          });
          onApproved(request, result);
        } catch (e) {
          const error = reviewError(e);
          if (error.reason === "slug_taken") setSlugNote({ ok: false, text: error.message });
          onError?.(request, error);
          throw new Error(error.message);
        }
      }}
    >
      <div className="space-y-3">
        <div>
          <label htmlFor={`${id}-name`} className={adminLabelClass}>
            Name
          </label>
          <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label htmlFor={`${id}-slug`} className={adminLabelClass}>
            Address
          </label>
          <div className="flex items-center gap-1.5">
            <span aria-hidden className="text-[14px] text-[var(--text-secondary)]">
              /w/
            </span>
            <Input
              id={`${id}-slug`}
              value={slug}
              autoFocus={focusSlug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
              spellCheck={false}
              autoCapitalize="off"
              aria-invalid={slugNote?.ok === false || undefined}
              aria-describedby={`${id}-slug-note`}
            />
          </div>
          <p
            id={`${id}-slug-note`}
            aria-live="polite"
            className={cn(
              "mt-1 min-h-[16px] text-[12px] leading-[16px]",
              slugNote?.ok === false ? "text-[var(--danger-text)]" : "text-[var(--text-tertiary)]",
            )}
          >
            {slugNote?.text ?? ""}
          </p>
        </div>
        <div>
          <button
            type="button"
            aria-expanded={limitsOpen}
            onClick={() => setLimitsOpen((v) => !v)}
            className="easel-hover -mx-1 flex h-7 items-center gap-1 rounded-[6px] px-1 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            {limitsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            Limits
            <span className="font-normal text-[var(--text-tertiary)]">
              {changedQuotas ? "· changed" : "· defaults"}
            </span>
          </button>
          {limitsOpen ? (
            <div className="mt-2">
              <QuotaFields idPrefix={`${id}-q`} values={values} onChange={setValues} columns={2} />
              <Button
                size="xs"
                variant="subtle"
                className="mt-2"
                disabled={!changedQuotas}
                onClick={() => setValues(quotaValues(defaults))}
              >
                Reset to defaults
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </ConfirmDialog>
  );
}
