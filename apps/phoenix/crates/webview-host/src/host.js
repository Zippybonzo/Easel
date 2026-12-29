// Runs in every email, before it. The email's own scripts never do: they're cleaned out, and its
// policy refuses them. This measures it and hands back what the box shouldn't keep.
(() => {
  const say = (kind, detail) => window.ipc.postMessage(JSON.stringify({ [kind]: detail }));
  let last = -1;
  const measure = () => {
    if (!document.body) return;
    // The root's height, not scrollHeight: that is never less than the box.
    const height = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (height !== last) {
      last = height;
      say("Height", { height });
    }
  };
  document.addEventListener("DOMContentLoaded", () => {
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(document.documentElement);
    watch.observe(document.body);
    // Twice, so that what's shown has been drawn.
    requestAnimationFrame(() => requestAnimationFrame(() => say("Shown", {})));
  });
  document.addEventListener("load", measure, true);

  addEventListener("mousedown", ({ clientX: x, clientY: y }) => say("Press", { x, y }), true);
  addEventListener(
    "keydown",
    (event) => {
      const { key, shiftKey: shift, altKey: alt, ctrlKey: control, metaKey: meta } = event;
      if (["Shift", "Alt", "Control", "Meta"].includes(key)) return;
      if ((control || meta) && (key === "c" || key === "a")) return;
      event.preventDefault();
      say("Key", { key, shift, alt, control, meta });
    },
    true,
  );
  addEventListener(
    "click",
    (event) => {
      const link = event.target instanceof Element && event.target.closest("a[href], area[href]");
      if (!link) return;
      const to = link.getAttribute("href");
      event.preventDefault();
      if (to.startsWith("#")) return;
      say("Link", { url: link.href.baseVal ?? link.href });
    },
    true,
  );
  // The webview's own menu offers to reload and go back, which an email can't.
  addEventListener("contextmenu", (event) => {
    const something = event.target instanceof Element && event.target.closest("a[href], img");
    if (!something && String(getSelection()) === "") event.preventDefault();
  });
})();
