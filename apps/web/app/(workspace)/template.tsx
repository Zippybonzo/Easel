"use client";

import { useEffect, useState } from "react";

// Remounts on every navigation, so the page that arrives fades in rather than snapping in.
// Once that entrance has played, content that streams in to replace the loading skeleton
// (loading.tsx) is not faded again: its own wireframe carries on from the skeleton and is
// revealed from beneath by RevealOnReady, so a second fade would only make it blink.
export default function WorkspaceTemplate({ children }: { children: React.ReactNode }) {
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setEntered(true), 200);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="easel-page-enter" data-entered={entered || undefined}>
      {children}
    </div>
  );
}
