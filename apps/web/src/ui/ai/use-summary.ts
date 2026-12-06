"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type SummaryError, summaryError } from "./summary-card";

/**
 * The state behind a one-shot summary: idle until asked, one request in flight at a time, and
 * an answer remembered for the session under `key` (a version pair, a thread at a given length)
 * so opening it again costs nothing. When the key changes the card follows: it shows the
 * remembered answer for the new key if there is one, and is closed otherwise. A request still
 * running for the old key is cancelled and never lands on the new one.
 *
 * Pass `key = null` while there is nothing to summarise.
 */

const REMEMBERED_MAX = 80;

/** A session-long memory of answers, oldest forgotten first. */
export const createSummaryMemory = () => new Map<string, string>();

export function useSummary(
  key: string | null,
  memory: Map<string, string>,
  fetchSummary: (signal: AbortSignal) => Promise<string>,
) {
  const [text, setText] = useState<string | null>(() => (key ? (memory.get(key) ?? null) : null));
  const [open, setOpen] = useState(() => !!key && memory.has(key));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<SummaryError | null>(null);
  const abort = useRef<AbortController | null>(null);
  const fetchRef = useRef(fetchSummary);
  fetchRef.current = fetchSummary;

  useEffect(() => {
    abort.current?.abort();
    abort.current = null;
    const known = key ? (memory.get(key) ?? null) : null;
    setText(known);
    setOpen(known !== null);
    setLoading(false);
    setError(null);
    return () => {
      abort.current?.abort();
      abort.current = null;
    };
  }, [key, memory]);

  const run = useCallback(() => {
    if (!key) return;
    const known = memory.get(key);
    setOpen(true);
    setError(null);
    if (known !== undefined) {
      setText(known);
      return;
    }
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setLoading(true);
    fetchRef
      .current(controller.signal)
      .then((answer) => {
        if (abort.current !== controller) return;
        memory.set(key, answer);
        if (memory.size > REMEMBERED_MAX) memory.delete(memory.keys().next().value as string);
        setText(answer);
        setLoading(false);
      })
      .catch((caught) => {
        if (abort.current !== controller || controller.signal.aborted) return;
        setError(summaryError(caught));
        setLoading(false);
      });
  }, [key, memory]);

  const close = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setOpen(false);
    setLoading(false);
    setError(null);
  }, []);

  return { text, open, loading, error, run, close };
}
