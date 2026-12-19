// Local/frontend configuration must point only at the dedicated TEST project.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PRODUCTION_PROJECT = 'kgnucuzqiauufyiageez';
const TEST_PROJECT = 'zscquwqjcjdzswbwzvsc';
const files = ['.env.example', '.env.local'].filter(f => existsSync(join(process.cwd(), f)));
let failed = false;

for (const file of files) {
  const content = readFileSync(join(process.cwd(), file), 'utf8');
  const url = content.match(/^\s*VITE_SUPABASE_URL\s*=\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
  if (!url) {
    console.error(`FAIL ${file}: VITE_SUPABASE_URL is missing.`);
    failed = true;
  } else if (url.includes(PRODUCTION_PROJECT)) {
    console.error(`FAIL ${file}: frontend URL points to PRODUCTION (${PRODUCTION_PROJECT}).`);
    failed = true;
  } else if (!url.includes(TEST_PROJECT)) {
    console.error(`FAIL ${file}: frontend URL must point only to TEST (${TEST_PROJECT}).`);
    failed = true;
  } else {
    console.log(`OK ${file}: TEST project`);
  }
}
if (failed) process.exit(1);
console.log(`Environment isolation OK (${files.length} file(s) checked).`);
