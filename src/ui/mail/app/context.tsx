"use client";

import type { LabelDTO, MailBootstrap, MailDatabaseInfo } from "@/lib/mail/types";
import { createContext, useContext } from "react";
import type { SearchChip } from "./search";

/** What the pieces of the Mail app share: the bootstrap and the app-level actions. */
export type MailAppValue = {
  boot: MailBootstrap;
  info: MailDatabaseInfo;
  compose: () => void;
  editLabel: (label: LabelDTO | null, auto?: boolean) => void;
  openSettings: (tab?: SettingsTab) => void;
  refreshBoot: () => Promise<unknown>;
  syncing: boolean;
  syncAll: () => void;
  /** The email open in the reader, if any (the list's keys step through it). */
  openId: string | null;
  /** Search chips (from:, label:, is:…) narrowing the open view. */
  chips: SearchChip[];
  setChips: (chips: SearchChip[]) => void;
};

export type SettingsTab = "general" | "accounts" | "labels" | "setup" | "google";

export const MailAppContext = createContext<MailAppValue | null>(null);

export function useMailApp(): MailAppValue {
  const value = useContext(MailAppContext);
  if (!value) throw new Error("useMailApp outside the Mail app");
  return value;
}

export const isTypingTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName));

/** Something else is taking keys: a dialog, a menu, a popover, the compose window (not a tooltip). */
export const keysTakenElsewhere = () =>
  !!document.querySelector("[role=dialog]:not([data-mail-reader]), [role=menu], [role=listbox]") ||
  [...document.querySelectorAll("[data-radix-popper-content-wrapper]")].some(
    (w) => !w.querySelector("[role=tooltip]"),
  ) ||
  !!document.querySelector("[data-compose-host] :focus, [data-compose-window]:focus-within");

export const mailChanged = () => window.dispatchEvent(new CustomEvent("easel:mail-changed"));
