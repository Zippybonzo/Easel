export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-[var(--bg-primary)] px-4 py-14 sm:py-20">
      <div className="mx-auto w-full max-w-[560px]">{children}</div>
    </main>
  );
}
