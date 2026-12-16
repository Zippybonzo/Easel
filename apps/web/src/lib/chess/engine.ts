/**
 * Stockfish 19 (the lite, single-threaded build) running in a Web Worker on this device. The
 * files are served from /stockfish; nothing about a game leaves the browser. One engine is shared
 * by everything on the page and does one job at a time, so a review and a live bar queue up
 * rather than fight over the CPU. Browser only.
 */
import type { Eval, Scored } from "./review";

const ENGINE_URL = "/stockfish/stockfish-19-lite-single.js";

export type Progress = Scored & { depth: number };

type Job = {
  fen: string;
  depth: number;
  onInfo?: (p: Progress) => void;
  resolve: (r: Scored | null) => void;
  reject: (e: unknown) => void;
  cancelled: boolean;
  latest: Progress | null;
};

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let current: Job | null = null;
const queue: Job[] = [];

function send(cmd: string) {
  worker?.postMessage(cmd);
}

/** True where WebAssembly workers exist (everywhere modern; false in old browsers and SSR). */
export function engineSupported(): boolean {
  return typeof Worker !== "undefined" && typeof WebAssembly !== "undefined";
}

function boot(): Promise<void> {
  if (ready) return ready;
  ready = new Promise<void>((resolve, reject) => {
    try {
      const w = new Worker(ENGINE_URL);
      worker = w;
      let uciok = false;
      w.onmessage = (ev: MessageEvent) => {
        const line = typeof ev.data === "string" ? ev.data : "";
        if (!line) return;
        if (!uciok) {
          if (line === "uciok") {
            uciok = true;
            send("setoption name Hash value 32");
            send("isready");
          }
          return;
        }
        if (line === "readyok") {
          w.onmessage = (e2: MessageEvent) => {
            if (typeof e2.data === "string") onLine(e2.data);
          };
          resolve();
        }
      };
      w.onerror = (e) => {
        reject(new Error(e.message || "The chess engine failed to start"));
        dispose();
      };
      send("uci");
    } catch (e) {
      reject(e);
    }
  });
  ready.catch(() => {
    ready = null;
  });
  return ready;
}

function dispose() {
  worker?.terminate();
  worker = null;
  ready = null;
  const err = new Error("The chess engine stopped");
  const jobs = [current, ...queue].filter((j): j is Job => !!j);
  current = null;
  queue.length = 0;
  for (const j of jobs) j.reject(err);
}

function parseScore(line: string, whiteToMove: boolean): Eval | null {
  const m = /\bscore (cp|mate) (-?\d+)/.exec(line);
  if (!m) return null;
  const n = Number(m[2]);
  const sign = whiteToMove ? 1 : -1;
  return m[1] === "cp" ? { cp: n * sign, mate: null } : { cp: null, mate: n * sign };
}

function onLine(line: string) {
  const job = current;
  if (!job) return;
  const white = job.fen.split(" ")[1] !== "b";
  if (line.startsWith("info ") && line.includes(" score ") && !/ (lower|upper)bound/.test(line)) {
    const ev = parseScore(line, white);
    if (!ev) return;
    const depth = Number(/\bdepth (\d+)/.exec(line)?.[1] ?? 0);
    const pv = / pv (.+)$/.exec(line)?.[1]?.split(" ") ?? [];
    if (/\bmultipv (\d+)/.test(line) && Number(/\bmultipv (\d+)/.exec(line)?.[1]) !== 1) return;
    job.latest = { eval: ev, best: pv[0] ?? job.latest?.best ?? null, pv, depth };
    if (!job.cancelled) job.onInfo?.(job.latest);
  } else if (line.startsWith("bestmove")) {
    const best = line.split(" ")[1];
    const result = job.latest
      ? { ...job.latest, best: best && best !== "(none)" ? best : job.latest.best }
      : null;
    current = null;
    if (job.cancelled) job.reject(new DOMException("cancelled", "AbortError"));
    else job.resolve(result);
    pump();
  }
}

function pump() {
  if (current || !worker) return;
  const next = queue.shift();
  if (!next) return;
  if (next.cancelled) {
    next.reject(new DOMException("cancelled", "AbortError"));
    return pump();
  }
  current = next;
  send(`position fen ${next.fen}`);
  send(`go depth ${next.depth}`);
}

/**
 * Searches a position to the given depth and resolves with the score (from White's side), the
 * best move and the line. `signal` abandons the job; `onInfo` gets the running result as the
 * search deepens, for a bar that fills in live.
 */
export async function analyse(
  fen: string,
  opts: { depth?: number; signal?: AbortSignal; onInfo?: (p: Progress) => void } = {},
): Promise<Scored | null> {
  if (opts.signal?.aborted) throw new DOMException("cancelled", "AbortError");
  await boot();
  return new Promise<Scored | null>((resolve, reject) => {
    const job: Job = {
      fen,
      depth: opts.depth ?? 14,
      onInfo: opts.onInfo,
      resolve,
      reject,
      cancelled: false,
      latest: null,
    };
    opts.signal?.addEventListener("abort", () => {
      job.cancelled = true;
      if (current === job) send("stop");
      else {
        const i = queue.indexOf(job);
        if (i >= 0) queue.splice(i, 1);
        reject(new DOMException("cancelled", "AbortError"));
      }
    });
    queue.push(job);
    pump();
  });
}

/** Frees the worker (and its memory) when nothing needs it any more. */
export function shutdownEngine() {
  if (current || queue.length) return;
  dispose();
}
