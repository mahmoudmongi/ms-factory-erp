// Fails if a local/env example file points the client at the Production
// Supabase project. This guards against repeating the 2026-12-09 incident
// where 26 migrations were applied to Production instead of QA.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PRODUCTION_PROJECT = 'zscquwqjcjdzswbwzvsc';
const QA_PROJECT = 'kgnucuzqiauufyiageez';
const files = ['.env.example', '.env.local'].filter(f => existsSync(join(process.cwd(), f)));

let failed = false;
for (const file of files) {
  const text = readFileSync(join(process.cwd(), file), 'utf8');
  const url = text.match(/^\s*VITE_SUPABASE_URL\s*=\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
  if (url.includes(PRODUCTION_PROJECT)) {
    console.error(`FAIL ${file}: VITE_SUPABASE_URL points at PRODUCTION (${PRODUCTION_PROJECT}).`);
    failed = true;
  } else if (url && !url.includes(QA_PROJECT)) {
    console.warn(`WARN ${file}: VITE_SUPABASE_URL is neither the known QA nor Production project: ${url}`);
  } else if (url) {
    console.log(`OK ${file}: QA project`);
  }
}

if (failed) process.exit(1);
console.log(`Environment isolation OK (${files.length} file(s) checked).`);
