"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiPatch } from "@/lib/fetcher";
import { useState } from "react";
import { Button } from "../button";
import { Select } from "../inputs";
import { useToast } from "../toast";
import {
  type AccessRequestStatus,
  type ApproveRole,
  DEFAULT_APPROVE_ROLE,
  approveRoles,
  approvedSentence,
} from "./access-request-state";

type Resolution = {
  status: AccessRequestStatus;
  role: ApproveRole | null;
  alreadyHadAccess?: boolean;
  alreadyAnswered?: boolean;
};

const patch = (
  requestId: string,
  status: AccessRequestStatus,
  role?: ApproveRole,
  undoing?: "granted" | "denied",
) => apiPatch<Resolution>(`/api/access-requests/${requestId}`, { status, role, undoing });

/**
 * Approve (with a role) or deny someone's request for a page, in place: in an Inbox item
 * and at the top of Share. Both can be undone from the toast.
 */
export function AccessRequestActions({
  requestId,
  name,
  guest,
  onResolved,
  className,
}: {
  requestId: string;
  name: string;
  guest: boolean;
  /** After approving, denying, or undoing either (`pending`). */
  onResolved: (status: AccessRequestStatus, role: ApproveRole | null) => void;
  className?: string;
}) {
  const { toast } = useToast();
  const [role, setRole] = useState<ApproveRole>(DEFAULT_APPROVE_ROLE);
  const [busy, setBusy] = useState<"granted" | "denied" | null>(null);

  const undo = (what: string, undoing: "granted" | "denied") => () =>
    void patch(requestId, "pending", undefined, undoing)
      .then((res) => {
        // Someone answered it differently since: leave their answer, and show it.
        if (res.alreadyAnswered) toast(`Someone else already answered ${name}'s request`);
        onResolved(res.status, res.role);
      })
      .catch(() => toast(`Couldn’t undo ${what}`, { tone: "error" }));

  const resolve = async (status: "granted" | "denied") => {
    setBusy(status);
    try {
      const res = await patch(requestId, status, role);
      onResolved(res.status, res.role);
      if (res.alreadyAnswered)
        toast(
          res.status === "granted"
            ? `${name}'s request was already approved`
            : `${name}'s request was already answered`,
        );
      else if (status === "denied")
        toast(`Denied ${name}'s request`, {
          action: { label: "Undo", onClick: undo("denying", "denied") },
        });
      else if (res.alreadyHadAccess) toast(`${name} can already open this page`);
      else
        toast(approvedSentence(name, res.role ?? role), {
          action: { label: "Undo", onClick: undo("approving", "granted") },
        });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t answer the request", { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)}>
      <Select
        value={role}
        onValueChange={(v) => setRole(v as ApproveRole)}
        options={approveRoles(guest)}
        aria-label={`Access to give ${name}`}
        disabled={!!busy}
        className="text-[13px] text-[var(--text-secondary)] [@media(pointer:coarse)]:h-9"
      />
      <Button
        size="xs"
        variant="primary"
        loading={busy === "granted"}
        disabled={!!busy}
        onClick={() => void resolve("granted")}
        className="px-2 [@media(pointer:coarse)]:h-9"
        aria-label={`Approve ${name}'s request`}
      >
        Approve
      </Button>
      <Button
        size="xs"
        variant="subtle"
        loading={busy === "denied"}
        disabled={!!busy}
        onClick={() => void resolve("denied")}
        className="px-2 [@media(pointer:coarse)]:h-9"
        aria-label={`Deny ${name}'s request`}
      >
        Deny
      </Button>
    </div>
  );
}
