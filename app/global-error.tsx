"use client";

import { reloadOnceForChunkError } from "@/ui/error-boundary";
import { useEffect } from "react";

const css = `
html,body{margin:0;min-height:100%}
body{display:flex;min-height:100vh;align-items:center;justify-content:center;font-family:Inter,ui-sans-serif,system-ui,-apple-system,Roboto,sans-serif;font-size:16px;line-height:1.5;background:#ffffff;color:rgb(55,53,47);-webkit-font-smoothing:antialiased}
main{max-width:420px;padding:24px;text-align:center}
h1{margin:0 0 8px;font-size:22px;font-weight:600;letter-spacing:-0.01em}
p{margin:0 0 20px;font-size:14px;color:rgba(55,53,47,0.65)}
button{height:32px;padding:0 12px;border:1px solid rgba(55,53,47,0.16);border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:14px;font-weight:500;cursor:pointer}
button:hover{background:rgba(55,53,47,0.08)}
@media (prefers-color-scheme:dark){
body{background:#191919;color:rgba(255,255,255,0.81)}
p{color:rgba(255,255,255,0.443)}
button{border-color:rgba(255,255,255,0.14)}
button:hover{background:rgba(255,255,255,0.055)}
}
`;

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (reloadOnceForChunkError(error)) return;
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <head>
        <title>Something went wrong</title>
        <style>{css}</style>
      </head>
      <body>
        <main>
          <h1>Something went wrong</h1>
          <p>Easel hit an unexpected problem. Your content is safe, so try again or reload.</p>
          <button type="button" onClick={reset}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
