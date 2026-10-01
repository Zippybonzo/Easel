export function crumbFor(teamspace: string | undefined, path: { title: string }[]): string {
  const titles = path.map((p) => p.title || "Untitled");
  const trail = titles.length > 2 ? [titles[0]!, "…", titles.at(-1)!] : titles;
  return [...(teamspace ? [teamspace] : []), ...trail].join(" / ");
}
