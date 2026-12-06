"use client";

import { evaluateFilter } from "@/database/filters";
import type { DatabaseStore } from "@/database/store";
import type { RowDTO } from "@/database/types";
import type { MailDatabaseInfo, ThreadPatch } from "@/lib/mail/types";
import { useMemo, useSyncExternalStore } from "react";
import { withStates } from "./model";

/**
 * Moves that feel instant. Archiving, trashing or restoring takes an email out of the open view
 * the moment it is asked for; the server catches up behind. A row is only taken out when the
 * view's own filter says the change takes it out (archiving in All mail leaves it there), it
 * comes back if the change fails or is undone, and a hide lets go on its own a few seconds
 * after the change landed, by when the reloaded view no longer has the row (or, should the
 * server disagree, shows it again).
 */

type Hide = { token: number; viewId: string; rowIds: ReadonlySet<string> };

const SETTLED_GRACE_MS = 8000;

let hides: Hide[] = [];
let nextToken = 1;
const listeners = new Set<() => void>();

const emit = () => {
  for (const l of listeners) l();
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const getHides = () => hides;
const NO_HIDES: Hide[] = [];

/** Takes these rows out of the view at once; returns the token that settles or undoes it. */
export function hideRows(viewId: string, rowIds: string[]): number {
  const token = nextToken++;
  hides = [...hides, { token, viewId, rowIds: new Set(rowIds) }];
  emit();
  return token;
}

/** The change landed: the reload that follows takes over; the hide goes after a grace period. */
export function settleHide(token: number) {
  setTimeout(() => unhide(token), SETTLED_GRACE_MS);
}

/** The change failed or was undone: the rows come back now. */
export function unhide(token: number) {
  if (!hides.some((h) => h.token === token)) return;
  hides = hides.filter((h) => h.token !== token);
  emit();
}

/** Rows of this view hidden right now. */
export function useHiddenRows(viewId: string | undefined): ReadonlySet<string> {
  const all = useSyncExternalStore(subscribe, getHides, () => NO_HIDES);
  return useMemo(() => {
    const out = new Set<string>();
    for (const h of all) if (h.viewId === viewId) for (const id of h.rowIds) out.add(id);
    return out;
  }, [all, viewId]);
}

/** Test seam. */
export function resetHides() {
  hides = [];
  emit();
}

/**
 * Of these changed rows, the ones the change takes out of the store's open view: they match
 * its filter now and won't once changed. A row the filter can't be read for locally (it didn't
 * match to begin with) is left to the server.
 */
export function rowsLeavingView(
  store: Pick<DatabaseStore, "database" | "view" | "localState">,
  changes: { row: RowDTO; values: Record<string, unknown> }[],
): string[] {
  const filter = store.localState.filter ?? store.view?.filter ?? null;
  if (!filter || !store.database) return [];
  const env = {
    properties: new Map(store.database.properties.map((p) => [p.id, p])),
    now: new Date(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  return changes
    .filter(
      ({ row, values }) =>
        evaluateFilter(row, filter, env) &&
        !evaluateFilter({ ...row, values: { ...row.values, ...values } }, filter, env),
    )
    .map(({ row }) => row.id);
}

/** A conversation change (as the thread API takes it) as the State switches it flips. */
export function stateChange(patch: ThreadPatch, sent: boolean): Record<string, boolean> {
  const change: Record<string, boolean> = {};
  if (patch.unread !== undefined) change.Unread = patch.unread;
  if (patch.starred !== undefined) change.Starred = patch.starred;
  if (patch.trashed !== undefined) change.Deleted = patch.trashed;
  if (patch.spam !== undefined) change.Spam = patch.spam;
  // Mail we sent is Sent, never in the Inbox or archived (statesFor on the server).
  if (!sent) {
    if (patch.spam) change.Inbox = false;
    if (patch.inInbox !== undefined) {
      change.Inbox = patch.inInbox;
      change.Archived = !patch.inInbox;
    }
  }
  return change;
}

/** A row's State and Labels as they will be once the conversation change lands. */
export function rowValuesAfter(
  row: RowDTO,
  info: MailDatabaseInfo,
  patch: ThreadPatch,
): Record<string, unknown> {
  const p = info.props;
  const current = row.values[p.state];
  const sent = !!info.states.Sent && Array.isArray(current) && current.includes(info.states.Sent);
  const values: Record<string, unknown> = {};
  const change = stateChange(patch, sent);
  if (Object.keys(change).length) values[p.state] = withStates(current, info, change);
  if (patch.addLabelIds?.length || patch.removeLabelIds?.length) {
    const labels = new Set<string>(Array.isArray(row.values[p.labels]) ? row.values[p.labels] : []);
    for (const id of patch.addLabelIds ?? []) labels.add(id);
    for (const id of patch.removeLabelIds ?? []) labels.delete(id);
    values[p.labels] = [...labels];
  }
  return values;
}
