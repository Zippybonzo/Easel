import { sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Which shared rooms (`db:<id>`, `base:<id>`) have at least one socket connected. Written by
 * the room's Durable Object on its first join and last leave only, and read by writers so a
 * publish can skip a room nobody is in without waking its object.
 */
export const roomOccupancy = sqliteTable("room_occupancy", {
  roomId: text("room_id").primaryKey(),
  since: text("since").notNull(),
});
