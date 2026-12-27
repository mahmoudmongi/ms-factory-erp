import pg from "pg";
import { readFileSync } from "node:fs";
const c = new pg.Client({ connectionString: process.env.DB_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
const r = await c.query(readFileSync(process.argv[2], "utf8"));
console.log(JSON.stringify(r.rows));
await c.end();
