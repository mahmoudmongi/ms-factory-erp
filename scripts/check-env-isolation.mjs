// Fail closed for local app configuration while keeping the committed template secret-free.
// Production is always forbidden. The approved QA/Test project is allowed only with an explicit opt-in.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PRODUCTION_PROJECT = 'kgnucuzqiauufyiageez';
const QA_TEST_PROJECT = 'zscquwqjcjdzswbwzvsc';
const examplePath = join(process.cwd(), '.env.example');
const localPath = join(process.cwd(), '.env.local');

if (existsSync(examplePath)) {
  const example = readFileSync(examplePath, 'utf8');
  const url = example.match(/^\s*VITE_SUPABASE_URL\s*=\s*(.+)$/m)?.[1]?.trim() ?? '';
  const key = example.match(/^\s*VITE_SUPABASE_PUBLISHABLE_KEY\s*=\s*(.+)$/m)?.[1]?.trim() ?? '';
  if (url !== 'https://YOUR_SUPABASE_PROJECT_REF.supabase.co' || key !== 'YOUR_SUPABASE_PUBLISHABLE_KEY') {
    console.error('FAIL .env.example: template must contain placeholders only, never live project credentials.');
    process.exit(1);
  }
}

if (!existsSync(localPath)) {
  console.log('Environment isolation OK: no .env.local present; no database is configured for local runtime.');
  process.exit(0);
}

const content = readFileSync(localPath, 'utf8');
const urlValue = content.match(/^\s*VITE_SUPABASE_URL\s*=\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
const key = content.match(/^\s*VITE_SUPABASE_PUBLISHABLE_KEY\s*=\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
if (!urlValue || !key) {
  console.error('FAIL .env.local: VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are required.');
  process.exit(1);
}
if (key === 'YOUR_SUPABASE_PUBLISHABLE_KEY' || key.length < 20 || /service[_-]?role|secret/i.test(key)) {
  console.error('FAIL .env.local: provide a valid browser-safe publishable key; secret/service_role keys are forbidden.');
  process.exit(1);
}

let projectRef = '';
try {
  const parsed = new URL(urlValue);
  if (
    parsed.protocol !== 'https:' ||
    (parsed.port && parsed.port !== '443') ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('invalid protocol, port, credentials, path, query or fragment');
  }
  const match = parsed.hostname.toLowerCase().match(/^([a-z0-9]{20})\.supabase\.co$/);
  if (!match) throw new Error('host is not an exact Supabase project URL');
  projectRef = match[1];
} catch {
  console.error('FAIL .env.local: VITE_SUPABASE_URL must be an exact HTTPS Supabase project URL.');
  process.exit(1);
}

if (projectRef === PRODUCTION_PROJECT) {
  console.error('FAIL .env.local: refusing to connect local development to Production.');
  process.exit(1);
}
if (projectRef === QA_TEST_PROJECT) {
  if (process.env.MSF_ALLOW_QA_TEST_DATABASE !== '1') {
    console.error('FAIL .env.local: QA/Test is reserved for controlled tests. Set MSF_ALLOW_QA_TEST_DATABASE=1 explicitly to opt in.');
    process.exit(1);
  }
  console.log('Environment isolation OK: explicitly opted in to the approved QA/Test database. Production remains forbidden.');
  process.exit(0);
}

console.log('Environment isolation OK: local configuration targets a non-production project. Confirm separate approval before using it.');
