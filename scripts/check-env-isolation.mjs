// Fails if local/frontend environment files point at the Production Supabase project.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PRODUCTION_PROJECT = 'kgnucuzqiauufyiageez';
const TEST_PROJECT = 'zscquwqjcjdzswbwzvsc';
const files = ['.env.example', '.env.local'].filter(f => existsSync(join(process.cwd(), f)));

let failed = false;
for (const file of files) {
  const text = readFileSync(join(process.cwd(), file), 'utf8');
  const url = text.match(/^\s*VITE_SUPABASE_URL\s*=\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
  if (url.includes(PRODUCTION_PROJECT)) {
    console.error(`FAIL ${file}: VITE_SUPABASE_URL points at PRODUCTION (${PRODUCTION_PROJECT}).`);
    failed = true;
  } else if (url && !url.includes(TEST_PROJECT)) {
    console.error(`FAIL ${file}: VITE_SUPABASE_URL must point at the dedicated TEST project (${TEST_PROJECT}).`);
    failed = true;
  } else if (url) {
    console.log(`OK ${file}: TEST project`);
  }
}
if (failed) process.exit(1);
console.log(`Environment isolation OK (${files.length} file(s) checked).`);
