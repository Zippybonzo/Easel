export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-dvh bg-[var(--bg-primary)]">{children}</div>;
}
