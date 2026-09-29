"use client";

import { useSyncExternalStore } from "react";

export function greetingFor(hour: number): string {
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const subscribe = (onChange: () => void) => {
  const timer = setInterval(onChange, 60_000);
  return () => clearInterval(timer);
};

export function HomeGreeting({ name }: { name: string }) {
  const hour = useSyncExternalStore<number | null>(
    subscribe,
    () => new Date().getHours(),
    () => null,
  );
  return (
    <h1 className={`mb-10 text-center text-[28px] font-bold${hour === null ? " invisible" : ""}`}>
      {greetingFor(hour ?? 12)}, {name}
    </h1>
  );
}
