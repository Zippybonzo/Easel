import { integer, text } from "drizzle-orm/sqlite-core";

export const timestamps = {
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
};

export const bool = (name: string) => integer(name, { mode: "number" });
export const json = <T>(name: string) => text(name, { mode: "json" }).$type<T>();
