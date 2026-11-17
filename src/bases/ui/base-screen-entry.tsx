"use client";

import dynamic from "next/dynamic";

/**
 * The base screen as its own chunk. The page route reaches it through a server-side
 * `await import()` (only for pages of kind "base"), which Next does not code-split for client
 * components: a static import here put the whole bases UI in the download of every page and
 * database. It is still server-rendered, and `dynamic()` with SSR on emits preload hints for its
 * chunks with the HTML, so a base opened directly loads as before.
 */
export const BaseScreen = dynamic(() => import("./base-screen").then((m) => m.BaseScreen));
