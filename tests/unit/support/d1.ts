import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

export const D1_MAX_BOUND_PARAMETERS = 100;

const MIGRATIONS = resolve(__dirname, "../../../drizzle");
const STAGED = resolve(__dirname, "../../../drizzle-staged");

const toSql = (value: unknown): SQLInputValue => {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return value as SQLInputValue;
};

class BoundStatement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    readonly params: unknown[],
  ) {
    if (params.length > D1_MAX_BOUND_PARAMETERS)
      throw new Error(`D1_ERROR: too many SQL variables (${params.length})`);
  }

  private prepared(arrays = false) {
    const stmt = this.db.prepare(this.sql);
    if (arrays) stmt.setReturnArrays(true);
    return stmt;
  }

  bind(...params: unknown[]) {
    return new BoundStatement(this.db, this.sql, params);
  }

  execute() {
    const stmt = this.prepared();
    const values = this.params.map(toSql);
    if (stmt.columns().length) return { results: stmt.all(...values), changes: 0 };
    const info = stmt.run(...values);
    return { results: [], changes: Number(info.changes) };
  }

  async all<T = unknown>() {
    return { results: this.execute().results as T[], success: true, meta: {} };
  }

  async first<T = unknown>(column?: string) {
    const row = (this.execute().results[0] ?? null) as Record<string, unknown> | null;
    if (!row) return null;
    return (column ? row[column] : row) as T;
  }

  async run() {
    const { changes } = this.execute();
    return { results: [], success: true, meta: { changes } };
  }

  async raw<T = unknown[]>() {
    const stmt = this.prepared(true);
    return stmt.all(...this.params.map(toSql)) as T[];
  }
}

export function createD1() {
  const db = new DatabaseSync(":memory:");
  const dirs = process.env.EASEL_ENFORCE === "1" ? [MIGRATIONS, STAGED] : [MIGRATIONS];
  for (const dir of dirs)
    for (const file of readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort())
      for (const statement of readFileSync(resolve(dir, file), "utf8").split(
        "--> statement-breakpoint",
      ))
        if (statement.trim()) db.exec(statement);

  return {
    sqlite: db,
    prepare(sql: string) {
      return new BoundStatement(db, sql, []);
    },
    async batch(statements: BoundStatement[]) {
      db.exec("BEGIN");
      try {
        const out = statements.map((s) => {
          const { results, changes } = s.execute();
          return { results, success: true, meta: { changes } };
        });
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    async exec(sql: string) {
      db.exec(sql);
      return { count: 0, duration: 0 };
    },
  };
}

export type TestD1 = ReturnType<typeof createD1>;
