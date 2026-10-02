// Remounts on every navigation, so the page that arrives fades in rather than snapping in.
export default function WorkspaceTemplate({ children }: { children: React.ReactNode }) {
  return <div className="easel-page-enter">{children}</div>;
}
