"use client";

import { useEffect, useState } from "react";

/** “Good morning”, from the reader’s own clock; the small hours are still evening, as on Home. */
export function greeting(hour: number): string {
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/**
 * The reader's hour. The server can't know their time of day, so until the browser says it is
 * null, and a greeting built on it stays invisible rather than briefly wrong.
 */
export function useLocalHour(): number | null {
  const [hour, setHour] = useState<number | null>(null);
  useEffect(() => setHour(new Date().getHours()), []);
  return hour;
}

/** What to call someone: the first word of their name, or their username. */
export function firstNameOf(user: { name: string; username: string }): string {
  return user.name.trim().split(/\s+/)[0] || user.username;
}
