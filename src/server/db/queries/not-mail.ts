/**
 * Mail is its own app: the Mail databases and the emails in them stay off Home (Jump back in,
 * Upcoming, teammates' edits) even though opening an email is a page visit.
 */
export const NOT_MAIL_SQL = (a: string) =>
  `(${a}.id NOT IN (SELECT database_id FROM mail_users WHERE database_id IS NOT NULL)
    AND (${a}.database_id IS NULL OR ${a}.database_id NOT IN (SELECT database_id FROM mail_users WHERE database_id IS NOT NULL)))`;
