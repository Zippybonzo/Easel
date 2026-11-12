"use client";

import { createContext, useContext } from "react";

const SettingsNavContext = createContext<(tab: string) => void>((tab) =>
  window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: tab })),
);

export const SettingsNavProvider = SettingsNavContext.Provider;

/** Switches the open settings dialog to another pane. */
export const useSettingsNav = () => useContext(SettingsNavContext);
