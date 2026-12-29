// Runs in every box. The webview has the wheel while the pointer is over it, so what its page has no
// use for goes back, as it would from a frame in a browser.
(() => {
  const { ipc } = window;
  // Whether something under the pointer still has room to scroll this way.
  const scrolls = (from, dx, dy) => {
    for (let at = from; at instanceof Element; at = at.parentElement) {
      const root = at === document.documentElement;
      const style = getComputedStyle(at);
      const can = (overflow) => root || overflow === "auto" || overflow === "scroll";
      if (Math.abs(dx) > Math.abs(dy)) {
        const room = at.scrollWidth - at.clientWidth;
        if (room > 1 && can(style.overflowX)) {
          if (dx < 0 ? at.scrollLeft > 0 : at.scrollLeft < room - 1) return true;
        }
      } else {
        const room = at.scrollHeight - at.clientHeight;
        if (room > 1 && can(style.overflowY)) {
          if (dy < 0 ? at.scrollTop > 0 : at.scrollTop < room - 1) return true;
        }
      }
    }
    return false;
  };
  addEventListener(
    "wheel",
    (event) => {
      // A map or a canvas that zooms has used it already.
      if (event.defaultPrevented) return;
      if (event.ctrlKey) return event.preventDefault();
      if (scrolls(event.target, event.deltaX, event.deltaY)) return;
      event.preventDefault();
      const line = event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? innerHeight : 1;
      const { clientX: x, clientY: y } = event;
      const turned = { x, y, dx: event.deltaX * line, dy: event.deltaY * line };
      ipc.postMessage(JSON.stringify({ Wheel: turned }));
    },
    { passive: false },
  );
})();
