import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createTestDb } from './harness.mjs';

// Static contract check between the React client and the replayed schema.
// It catches the class of defect where a screen silently queries a column or
// table that the migrations never created (e.g. product_variants.organization_id).

const root = new URL('../../', import.meta.url);
const files = readdirSync(new URL('src/', root), { recursive: true })
  .filter((name) => typeof name === 'string' && name.endsWith('.tsx'))
  .map((name) => ({ name, text: readFileSync(new URL(`src/${name}`, root), 'utf8') }));

function splitTopLevel(body) {
  const parts = [];
  let depth = 0, current = '', quote = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) { current += ch; if (ch === quote && body[i - 1] !== '\\') quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; current += ch; continue; }
    if ('{[('.includes(ch)) depth++;
    else if ('}])'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; } else current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function objectKeysAt(text, openIndex) {
  let depth = 0, quote = null, end = -1;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === quote && text[i - 1] !== '\\') quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) { end = i; break; }
  }
  if (end < 0) return [];
  return splitTopLevel(text.slice(openIndex + 1, end))
    .map((part) => /^\s*([A-Za-z_]\w*)\s*:/.exec(part)?.[1])
    .filter(Boolean);
}

test('frontend contract: RPCs, tables, columns and filters exist in the schema', async () => {
  const db = await createTestDb();
  const columns = new Map();
  for (const row of (await db.query(`
    select table_name, column_name from information_schema.columns where table_schema = 'public'
  `)).rows) {
    if (!columns.has(row.table_name)) columns.set(row.table_name, new Set());
    columns.get(row.table_name).add(row.column_name);
  }
  const routines = new Map();
  for (const row of (await db.query(`
    select p.proname, pg_get_function_arguments(p.oid) args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
  `)).rows) {
    if (!routines.has(row.proname)) routines.set(row.proname, new Set());
    for (const part of String(row.args || '').split(',')) {
      const name = /^\s*(?:IN\s+|OUT\s+|INOUT\s+)?([A-Za-z_]\w*)/.exec(part)?.[1];
      if (name) routines.get(row.proname).add(name);
    }
  }

  const problems = [];
  for (const file of files) {
    const { name, text } = file;

    for (const match of text.matchAll(/\.rpc\(\s*["'`]([A-Za-z_]\w*)["'`]/g)) {
      const routine = match[1];
      if (!routines.has(routine)) { problems.push(`${name}: unknown RPC ${routine}`); continue; }
      let index = match.index + match[0].length;
      while (/\s/.test(text[index] || '')) index++;
      if (text[index] !== ',') continue;
      while (index < text.length && text[index] !== '{' && text[index] !== ')') index++;
      if (text[index] !== '{') continue;
      const known = routines.get(routine);
      for (const key of objectKeysAt(text, index)) {
        if (key.startsWith('p_') && !known.has(key)) problems.push(`${name}: ${routine} has no argument ${key}`);
      }
    }

    for (const match of text.matchAll(/\.from\(\s*["'`]([A-Za-z_]\w*)["'`]/g)) {
      const table = match[1];
      if (!columns.has(table)) { problems.push(`${name}: unknown table ${table}`); continue; }
      const nextFrom = text.indexOf('.from(', match.index + match[0].length);
      const semicolon = text.indexOf(';', match.index);
      const chainEnd = Math.min(
        match.index + 700,
        semicolon > 0 ? semicolon : text.length,
        nextFrom > 0 ? nextFrom : text.length,
      );
      const chain = text.slice(match.index, chainEnd);

      const select = /\.select\(\s*["'`]([^"'`]+)["'`]/.exec(chain);
      if (select && !/[()*:!>]/.test(select[1])) {
        for (const column of select[1].split(',').map((value) => value.trim()).filter(Boolean)) {
          if (!columns.get(table).has(column)) problems.push(`${name}: ${table} has no column ${column}`);
        }
      }

      for (const filter of chain.matchAll(/\.(?:eq|neq|gt|gte|lt|lte|like|ilike|is|in|contains|containedBy|overlaps|order|textSearch|match|filter)\(\s*["'`]([A-Za-z_]\w*)["'`]/g)) {
        if (!columns.get(table).has(filter[1])) problems.push(`${name}: ${table} has no column ${filter[1]} (filter)`);
      }

      for (const write of chain.matchAll(/\.(?:insert|upsert|update)\(\s*\{/g)) {
        for (const key of objectKeysAt(chain, write.index + write[0].length - 1)) {
          if (!columns.get(table).has(key)) problems.push(`${name}: ${table} has no column ${key} (write)`);
        }
      }
    }
  }

  assert.deepEqual(problems, [], `frontend/schema contract violations:\n${problems.join('\n')}`);
  await db.close();
});
