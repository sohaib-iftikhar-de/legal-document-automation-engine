import { readFileSync } from "node:fs";
import pg from "pg";
import { config } from "../config.js";

export type Db = pg.Pool;

export function createDb(url = config.databaseUrl): Db {
  return new pg.Pool({ connectionString: url, max: 10 });
}

export async function migrate(db: Db): Promise<void> {
  const sql = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
  await db.query(sql);
}
