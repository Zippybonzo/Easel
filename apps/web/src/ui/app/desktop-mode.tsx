"use client";

import { createContext, useContext } from "react";

/**
 * Where the shell is drawn: an ordinary browser ("web"), a tab in Easel Desktop ("tab"), or
 * Easel Desktop's shared sidebar view ("sidebar"). The server knows from the user agent (see
 * packages/desktop-bridge), so what Desktop draws itself (the sidebar toggle, New page, search)
 * is left out of the HTML rather than hidden after the fact.
 */
export type DesktopShellMode = "web" | "tab" | "sidebar";

const DesktopModeContext = createContext<DesktopShellMode>("web");

export const DesktopModeProvider = DesktopModeContext.Provider;

export const useDesktopMode = () => useContext(DesktopModeContext);

/** Inside Easel Desktop, in a tab or the sidebar. */
export const useInDesktop = () => useContext(DesktopModeContext) !== "web";
