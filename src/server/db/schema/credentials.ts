import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { timestamps } from "./_shared";

export const userCredentials = sqliteTable(
  "user_credentials",
  {
    userId: text("user_id").primaryKey(),
    login: text("login").notNull(),
    passwordHash: text("password_hash").notNull(),
    failedCount: integer("failed_count").notNull().default(0),
    lockedUntil: text("locked_until"),
    lastLoginAt: text("last_login_at"),
    ...timestamps,
  },
  (t) => [uniqueIndex("user_credentials_login_uq").on(t.login)],
);
