import { readdirSync } from "node:fs";
import { join } from "node:path";

const directory = join(process.cwd(), "supabase", "migrations");
const files = readdirSync(directory).filter((file) => file.endsWith(".sql")).sort();
const versions = new Set();
const names = new Set();
const errors = [];

for (const file of files) {
  const match = /^(\d{14})_([a-z0-9_]+)\.sql$/.exec(file);
  if (!match) {
    errors.push(`Invalid migration filename: ${file}`);
    continue;
  }
  const [, version, name] = match;
  if (versions.has(version)) errors.push(`Duplicate migration version: ${version}`);
  if (names.has(name)) errors.push(`Duplicate migration name: ${name}`);
  versions.add(version);
  names.add(name);
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Validated ${files.length} migration files: timestamps and names are unique and use the Supabase convention.`);
}
