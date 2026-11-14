/** A workspace's picture: its uploaded icon, its Discord server's, or its first letter. */
export function WorkspaceIcon({
  name,
  iconFileId,
  guildIcon,
  size = 22,
}: {
  name: string;
  iconFileId: string | null;
  guildIcon?: string | null;
  size?: number;
}) {
  const src = iconFileId ? `/api/files/${iconFileId}?v=thumb` : (guildIcon ?? null);
  // A quarter of the side, like teamspace tiles, so a 16px icon is not a circle and a 34px one is not boxy.
  const borderRadius = Math.max(4, Math.round(size * 0.25));
  if (src) {
    return (
      <img
        src={src}
        alt=""
        style={{ width: size, height: size, borderRadius }}
        className="shrink-0 object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), borderRadius }}
      className="flex shrink-0 items-center justify-center bg-[var(--accent-fill)] font-semibold leading-none text-white"
    >
      {(name.trim().slice(0, 1) || "?").toUpperCase()}
    </span>
  );
}
