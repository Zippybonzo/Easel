// Runs in an embed's own page, not in frames inside it. A link that leaves the site for another
// opens in the browser; the site's own moves stay in the box.
addEventListener("click", (event) => {
  const link =
    event.isTrusted && event.target instanceof Element && event.target.closest("a[href]");
  if (!link || event.defaultPrevented || link.target === "_blank") return;
  if (!/^https?:$/.test(link.protocol) || link.origin === location.origin) return;
  event.preventDefault();
  window.open(link.href);
});
