"use client";

import { useEffect, useState } from "react";
import { useIsDark } from "./block-chrome";

let mermaidModule: Promise<any> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let renders = 0;

function renderMermaid(code: string, dark: boolean): Promise<string> {
  const job = queue.then(async () => {
    mermaidModule ??= import("mermaid").then((m) => m.default);
    const mermaid = await mermaidModule;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: dark ? "dark" : "neutral",
      fontFamily: "inherit",
    });
    await mermaid.parse(code);
    const { svg } = await mermaid.render(`easel-mermaid-${++renders}`, code);
    return svg as string;
  });
  queue = job.catch(() => {});
  return job;
}

export function MermaidPreview({ code }: { code: string }) {
  const dark = useIsDark();
  const [state, setState] = useState<{ svg: string; error: string }>({ svg: "", error: "" });

  useEffect(() => {
    if (!code.trim()) {
      setState({ svg: "", error: "" });
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      renderMermaid(code, dark)
        .then((svg) => {
          if (!cancelled) setState({ svg, error: "" });
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          const message = e instanceof Error ? e.message : String(e);
          setState((prev) => ({ ...prev, error: message.split("\n").slice(0, 4).join("\n") }));
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, dark]);

  return (
    <div contentEditable={false} className="easel-mermaid" data-error={!!state.error || undefined}>
      {!code.trim() ? (
        <div className="easel-mermaid-empty">Write Mermaid syntax to draw a diagram</div>
      ) : state.error && !state.svg ? (
        <pre className="easel-mermaid-error">{state.error}</pre>
      ) : state.svg ? (
        <div
          className="easel-mermaid-svg"
          // Mermaid runs with securityLevel "strict", which sanitises its own output.
          dangerouslySetInnerHTML={{ __html: state.svg }}
        />
      ) : (
        <div className="easel-mermaid-empty">Rendering diagram…</div>
      )}
      {state.error && state.svg ? <pre className="easel-mermaid-error">{state.error}</pre> : null}
    </div>
  );
}
