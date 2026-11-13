/**
 * Debounced saver where the latest edit always wins.
 *
 * Only one request is in flight at a time. Edits made meanwhile replace each other, and the
 * newest is sent when the current request settles, so a slow server can never apply an older
 * document after a newer one. `flush` sends any waiting edit now (used when leaving the page).
 */
export function createOrderedSaver<T>(
  send: (value: T) => Promise<unknown>,
  ms: number,
  onError?: (error: unknown) => void,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting: { value: T } | null = null;
  let running: Promise<void> | null = null;

  const pump = (): Promise<void> => {
    if (running) return running;
    running = (async () => {
      while (waiting) {
        const { value } = waiting;
        waiting = null;
        try {
          await send(value);
        } catch (error) {
          onError?.(error);
        }
      }
    })().finally(() => {
      running = null;
    });
    return running;
  };

  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  return {
    save(value: T) {
      waiting = { value };
      clear();
      timer = setTimeout(() => {
        timer = null;
        void pump();
      }, ms);
    },
    /** Sends the newest waiting edit now and resolves once everything has settled. */
    flush(): Promise<void> {
      clear();
      return waiting || running ? pump() : Promise.resolve();
    },
    cancel() {
      clear();
      waiting = null;
    },
  };
}
