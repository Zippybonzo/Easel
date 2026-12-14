"use client";

import { parseActivityBody } from "@/lib/activities/registry";
import dynamic from "next/dynamic";

// The board and chess.js load only in rooms that have a game in them.
const ChessCard = dynamic(() => import("./chess-card"), {
  ssr: false,
  loading: () => (
    <div className="easel-chess-card is-loading" aria-busy>
      <div className="easel-chess-skeleton" />
    </div>
  ),
});

/** The card for a message whose whole body is an activity token, or null if it isn't one. */
export function ActivityCard({ body, roomId, me }: { body: string; roomId: string; me: string }) {
  const ref = parseActivityBody(body);
  if (!ref) return null;
  if (ref.activity === "chess") return <ChessCard roomId={roomId} gameId={ref.sessionId} me={me} />;
  return null;
}
