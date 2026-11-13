"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { SketchDefs } from "./sketch";

let owner: symbol | null = null;
const waiting = new Set<() => void>();

/**
 * `SketchDefs` for screens outside the landing page that use the sketch kit (onboarding, for
 * one). However many drawings mount, the `mk-sketch` filter is defined once, in <body>; when the
 * component holding it unmounts, another one still on screen takes it over. Where the landing
 * page already rendered `SketchDefs`, this renders nothing.
 */
export function SketchDefsOnce() {
  const [mine, setMine] = useState(false);
  useEffect(() => {
    const me = Symbol("sketch-defs");
    const claim = () => {
      if (owner || document.getElementById("mk-sketch")) return;
      owner = me;
      setMine(true);
    };
    waiting.add(claim);
    claim();
    return () => {
      waiting.delete(claim);
      if (owner !== me) return;
      owner = null;
      for (const next of waiting) {
        next();
        if (owner) break;
      }
    };
  }, []);
  return mine ? createPortal(<SketchDefs />, document.body) : null;
}
