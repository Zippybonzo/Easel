/**
 * Saves the latest value of a field the person is typing into: a quiet moment after the last
 * keystroke, one request at a time and in order, and at once when asked to flush (leaving the
 * page, closing the tab). A plain debounce dropped the last edit when you navigated away inside
 * its wait, and could let an older request land after a newer one.
 */
export type LatestSaver<T> = {
  /** A new value; it is sent once typing pauses for `delayMs`. */
  set(value: T): void;
  /** Sends a waiting value now. `keepalive` lets the request outlive the page. */
  flush(keepalive?: boolean): Promise<void>;
  /** Drops a waiting value without sending it. */
  cancel(): void;
  /** True while a value is waiting to be sent. */
  pending(): boolean;
};

export function latestSaver<T>(
  send: (value: T, options: { keepalive: boolean }) => Promise<unknown>,
  delayMs: number,
  onError?: (error: unknown) => void,
): LatestSaver<T> {
  let waiting: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();

  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const flush = (keepalive = false) => {
    clear();
    if (!waiting) return chain;
    const { value } = waiting;
    waiting = null;
    // The page is going away: there is no time to wait behind an earlier request.
    if (keepalive) {
      const now = send(value, { keepalive }).then(
        () => undefined,
        (error) => onError?.(error),
      );
      chain = chain.then(() => now);
      return chain;
    }
    chain = chain.then(() =>
      send(value, { keepalive }).then(
        () => undefined,
        (error) => onError?.(error),
      ),
    );
    return chain;
  };

  return {
    set(value) {
      waiting = { value };
      clear();
      timer = setTimeout(() => void flush(), delayMs);
    },
    flush,
    cancel() {
      clear();
      waiting = null;
    },
    pending: () => waiting !== null,
  };
}
