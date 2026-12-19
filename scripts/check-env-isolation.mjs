// Fail closed for local app configuration while keeping the committed template secret-free.
// Local development must use a dedicated Supabase project, never Production or the retired Test project.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PRODUCTION_PROJECT = 'kgnucuzqiauufyiageez';
const RETIRED_TEST_PROJECT = 'zscquwqjcjdzswbwzvsc';
const examplePath = join(process.cwd(), '.env.example');
const localPath = join(process.cwd(), '.env.local');

if (existsSync(examplePath)) {
  const example = readFileSync(examplePath, 'utf8');
  const url = example.match(/^\\s*VITE_SUPABASE_URL\\s*=\\s*(.+)$/m)?.[1]?.trim() ?? '';
  const key = example.match(/^\\s*VITE_SUPABASE_PUBLISHABLE_KEY\\s*=\\s*(.+)$/m)?.[1]?.trim() ?? '';
  if (!url.includes('YOUR_SUPABASE_PROJECT_REF') || key !== 'YOUR_SUPABASE_PUBLISHABLE_KEY') {
    console.error('FAIL .env.example: template must contain placeholders only, never live project credentials.');
    process.exit(1);
  }
}

if (!existsSync(localPath)) {
  console.log('Environment isolation OK: no .env.local present; configure a dedicated non-production Supabase project before local runtime.');
  process.exit(0);
}

const content = readFileSync(localPath, 'utf8');
const url = content.match(/^\\s*VITE_SUPABASE_URL\\s*=\\s*(.+)$/m)?.[1]?.trim().replace(/^['\"]|['\"]$/g, '') ?? '';
const key = content.match(/^\\s*VITE_SUPABASE_PUBLISHABLE_KEY\\s*=\\s*(.+)$/m)?.[1]?.trim().replace(/^['\"]|['\"]$/g, '') ?? '';
if (!url || !key) {
  console.error('FAIL .env.local: VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are required.');
  process.exit(1);
}
if (!url.startsWith('https://') || !url.includes('.supabase.co')) {
  console.error('FAIL .env.local: VITE_SUPABASE_URL must be a valid Supabase HTTPS project URL.');
  process.exit(1);
}
if (url.includes(PRODUCTION_PROJECT)) {
  console.error('FAIL .env.local: refusing to connect local development to Production.');
  process.exit(1);
}
if (url.includes(RETIRED_TEST_PROJECT)) {
  console.error('FAIL .env.local: the retired Test project is not an allowed development target.');
  process.exit(1);
}
if (key === 'YOUR_SUPABASE_PUBLISHABLE_KEY' || key.length < 20) {
  console.error('FAIL .env.local: provide a valid publishable key for the dedicated development project.');
  process.exit(1);
}
console.log('Environment isolation OK: local configuration targets a dedicated non-production Supabase project.');
