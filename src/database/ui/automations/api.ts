import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import type { Action, AutomationDTO, Trigger } from "@/server/automations/types";

export type { Action, AutomationDTO, Trigger, ValueSpec } from "@/server/automations/types";

export type DraftAction = Action & { urlHint?: string };

export type AutomationDraft = {
  name: string;
  triggers: Trigger[];
  filter: any | null;
  actions: DraftAction[];
};

export type AutomationList = {
  canManage: boolean;
  automations: AutomationDTO[];
  workspaceWebhook: boolean;
};

const base = (databaseId: string) => `/api/databases/${databaseId}/automations`;

const body = (draft: AutomationDraft) => ({
  name: draft.name.trim() || "Untitled automation",
  triggers: draft.triggers,
  filter: draft.filter?.conditions?.length ? draft.filter : null,
  actions: draft.actions.map(({ urlHint: _hint, ...action }) => action),
});

export const listAutomations = (databaseId: string) => apiGet<AutomationList>(base(databaseId));

export const createAutomation = (databaseId: string, draft: AutomationDraft) =>
  apiPost<{ automation: AutomationDTO }>(base(databaseId), body(draft));

export const updateAutomation = (databaseId: string, id: string, draft: AutomationDraft) =>
  apiPatch<{ automation: AutomationDTO }>(`${base(databaseId)}/${id}`, body(draft));

export const setAutomationEnabled = (databaseId: string, id: string, enabled: boolean) =>
  apiPatch<{ automation: AutomationDTO }>(`${base(databaseId)}/${id}`, { enabled });

export const deleteAutomation = (databaseId: string, id: string) =>
  apiDelete(`${base(databaseId)}/${id}`);

export const draftOf = (automation: AutomationDTO): AutomationDraft => ({
  name: automation.name,
  triggers: automation.triggers,
  filter: automation.filter,
  actions: automation.actions as DraftAction[],
});

export const emptyDraft = (): AutomationDraft => ({
  name: "",
  triggers: [{ type: "page_added" }],
  filter: null,
  actions: [],
});

export const defaultTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
