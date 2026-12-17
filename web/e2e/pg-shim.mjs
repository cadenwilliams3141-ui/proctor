/* lib/db.ts, over plain Postgres, for the smoke test only.
 *
 * The app speaks Neon's HTTP driver, which cannot reach a local Postgres: it
 * sends its queries to https://api.<host>/sql. The smoke test runs the app's
 * real route handlers in-process, with vitest pointing "@/lib/db" here
 * (e2e/vitest.config.mts). Nothing in the app imports this file, and the
 * production data layer is unchanged.
 *
 * Same signature as lib/db.ts: `sql` is a tagged template that resolves to the
 * rows, values become bound parameters, and `unsafe(raw)` splices a fragment
 * the code itself chose (a column list) into the text. */

import pg from "pg";

const url = process.env.SMOKE_DATABASE_URL;
if (!url) throw new Error("SMOKE_DATABASE_URL is not set (web/e2e/README.md).");

const pool = new pg.Pool({ connectionString: url, max: 4 });

class Raw {
  constructor(text) {
    this.text = text;
  }
}

export const unsafe = (raw) => new Raw(raw);

export const sql = (strings, ...values) => {
  let text = strings[0];
  const params = [];
  values.forEach((v, i) => {
    if (v instanceof Raw) text += v.text;
    else {
      params.push(v);
      text += `$${params.length}`;
    }
    text += strings[i + 1];
  });
  return pool.query(text, params).then((r) => r.rows);
};

export const end = () => pool.end();
