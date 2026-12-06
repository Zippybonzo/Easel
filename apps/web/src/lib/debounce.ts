export function debounce<T extends (...args: any[]) => void>(fn: T, ms: number) {
  let t: ReturnType<typeof setTimeout> | null = null;
  const wrapped = (...args: Parameters<T>) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => {
    if (t) clearTimeout(t);
    t = null;
  };
  return wrapped as T & { cancel(): void };
}

export function throttle<T extends (...args: any[]) => void>(fn: T, ms: number) {
  let last = 0;
  let pending: Parameters<T> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return ((...args: Parameters<T>) => {
    const now = Date.now();
    if (now - last >= ms) {
      last = now;
      fn(...args);
    } else {
      pending = args;
      if (!timer) {
        timer = setTimeout(
          () => {
            timer = null;
            last = Date.now();
            if (pending) fn(...pending);
            pending = null;
          },
          ms - (now - last),
        );
      }
    }
  }) as T;
}
