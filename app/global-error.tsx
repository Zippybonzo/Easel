"use client";

import { reloadOnceForChunkError } from "@/ui/error-boundary";
import { useEffect } from "react";

const css = `
html,body{margin:0;min-height:100%}
body{display:flex;min-height:100dvh;align-items:center;justify-content:center;font-family:Inter,ui-sans-serif,system-ui,-apple-system,Roboto,sans-serif;font-size:16px;line-height:1.5;background:#ffffff;color:rgb(55,53,47);-webkit-font-smoothing:antialiased}
main{box-sizing:border-box;width:100%;max-width:420px;padding:48px 24px;text-align:center}
.mark{display:flex;width:40px;height:40px;margin:0 auto 20px;align-items:center;justify-content:center;border-radius:10px;background:rgb(35,131,226);color:#fff;font-size:18px;font-weight:700}
h1{margin:0;font-size:22px;font-weight:600;line-height:28px;text-wrap:balance}
p{margin:8px 0 0;font-size:14px;line-height:20px;color:rgba(55,53,47,0.7);text-wrap:pretty}
.actions{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:20px}
button{height:32px;padding:0 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:14px;font-weight:500;cursor:pointer;transition:background-color 90ms cubic-bezier(.2,0,0,1)}
button.outline{border-color:rgba(55,53,47,0.16)}
button.subtle{color:rgba(55,53,47,0.7)}
button:hover{background:rgba(55,53,47,0.08)}
button:active{background:rgba(55,53,47,0.12)}
button:focus-visible{outline:2px solid rgb(35,131,226);outline-offset:1px}
.detail{margin-top:20px;font-size:12px;line-height:16px;color:rgba(55,53,47,0.5);overflow-wrap:anywhere}
.detail span{user-select:all}
@media (prefers-color-scheme:dark){
body{background:#191919;color:rgba(255,255,255,0.81)}
p,button.subtle{color:rgba(255,255,255,0.5)}
button.outline{border-color:rgba(255,255,255,0.16)}
button:hover{background:rgba(255,255,255,0.055)}
button:active{background:rgba(255,255,255,0.103)}
.detail{color:rgba(255,255,255,0.36)}
}
@media (prefers-reduced-motion:reduce){button{transition:none}}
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
        <title>Something went wrong · Easel</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{css}</style>
      </head>
      <body>
        <main>
          <span className="mark" aria-hidden>
            E
          </span>
          <h1>Something went wrong</h1>
          <p>
            Easel hit an unexpected problem. Your content is safe. Try again, or reload the page if
            that doesn’t help.
          </p>
          <div className="actions">
            <button type="button" className="outline" onClick={reset}>
              Try again
            </button>
            <button type="button" className="subtle" onClick={() => window.location.reload()}>
              Reload page
            </button>
          </div>
          {error.digest ? (
            <p className="detail">
              Error ID: <span>{error.digest}</span>
            </p>
          ) : null}
        </main>
      </body>
    </html>
  );
}
