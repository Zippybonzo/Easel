import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-[28px] font-bold">This page does not exist</h1>
      <p className="text-[15px] text-[var(--text-secondary)]">
        It may have been deleted, or you may not have access to it.
      </p>
      <Link
        href="/"
        className="mt-2 inline-flex h-9 items-center rounded-[6px] bg-[var(--accent)] px-4 text-[14px] font-medium text-white"
      >
        Back to Home
      </Link>
    </main>
  );
}
