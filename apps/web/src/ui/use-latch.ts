"use client";

import { useState } from "react";

export function useLatch(value: boolean): boolean {
  const [latched, setLatched] = useState(value);
  if (value && !latched) setLatched(true);
  return value || latched;
}
