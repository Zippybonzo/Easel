/**
 * Activities in Easel Chat: things a room can do together besides talk, in the spirit of
 * Discord's. An activity is started in a room, shows up there as a card in the conversation
 * (a message whose body is `<activity:ID:SESSIONID>`), and everyone who can read the room can
 * watch it. Chess is the first and, for now, the only one.
 *
 * To add another: describe it here, give it a session table and service under
 * `src/server/chat/activities/`, its routes under `/api/chat/rooms/:roomId/activities/<id>`,
 * and a card in `src/ui/chat/activities/` registered in `registry.tsx`.
 */

export type ActivityId = "chess";

export type ActivityDef = {
  id: ActivityId;
  name: string;
  description: string;
  /** Who it's for, shown in the launcher. */
  players: string;
};

export const ACTIVITIES: Record<ActivityId, ActivityDef> = {
  chess: {
    id: "chess",
    name: "Chess",
    description:
      "Challenge someone to a game. Everyone in the channel can watch, and wins move your rating.",
    players: "2 players, others spectate",
  },
};

export const ACTIVITY_LIST: ActivityDef[] = Object.values(ACTIVITIES);

/** `<activity:chess:01J…>`: the body of the message that carries an activity into a room. */
export const ACTIVITY_TOKEN = /<activity:([a-z]{2,20}):([0-9A-HJKMNP-TV-Z]{26})>/g;
export const ACTIVITY_ONLY = /^<activity:([a-z]{2,20}):([0-9A-HJKMNP-TV-Z]{26})>$/;

export const activityToken = (activity: ActivityId, sessionId: string): string =>
  `<activity:${activity}:${sessionId}>`;

export function parseActivityBody(body: string): { activity: string; sessionId: string } | null {
  const m = ACTIVITY_ONLY.exec(body.trim());
  return m ? { activity: m[1]!, sessionId: m[2]! } : null;
}

export const isActivityId = (id: string): id is ActivityId => id in ACTIVITIES;
