import { pageTitleText } from "@/lib/page-title";

/** A breadcrumb as one line: teamspace / first ancestor / … / parent. Untitled ancestors read as their first line. */
export function crumbFor(
  teamspace: string | undefined,
  path: { title: string; firstLine?: string }[],
): string {
  const titles = path.map((p) => pageTitleText(p.firstLine ? "" : p.title, p.firstLine, 32));
  const trail = titles.length > 2 ? [titles[0]!, "…", titles.at(-1)!] : titles;
  return [...(teamspace ? [teamspace] : []), ...trail].join(" / ");
}
