// Fail closed: Production and unapproved Supabase projects are never valid local targets.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PRODUCTION_PROJECT = 'zscquwqjcjdzswbwzvsc';
const QA_TEST_PROJECT = 'kgnucuzqiauufyiageez';
const root = process.cwd();
const examplePath = join(root, '.env.example');
const localPath = join(root, '.env.local');

// Connection URLs are never printed: only the 20-char project ref is compared.
function projectRefFromDatabaseUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') return '';
  const host = parsed.hostname.toLowerCase();
  const fromHost = host.match(/^(?:db\.)?([a-z0-9]{20})\.supabase\.co$/)?.[1];
  if (fromHost) return fromHost;
  // Pooler style: postgres.<ref>@...pooler.supabase.com
  let user = '';
  try {
    user = decodeURIComponent(parsed.username || '');
  } catch {
    return '';
  }
  return user.toLowerCase().match(/^[a-z_][a-z0-9_]*\.([a-z0-9]{20})$/)?.[1] ?? '';
}

function databaseProject(envName) {
  const raw = (process.env[envName] ?? '').trim();
  if (!raw) return { name: envName, ref: '' };
  const ref = projectRefFromDatabaseUrl(raw);
  if (!ref) {
    // Local or self-hosted Postgres is legitimate; nothing to compare against.
    console.log(`Note: ${envName} does not resolve to a Supabase project ref; project comparison skipped.`);
  }
  return { name: envName, ref };
}

const testTarget = databaseProject('TEST_DATABASE_URL');
const productionTarget = databaseProject('PRODUCTION_DATABASE_URL');
const targetProblems = [];
if (testTarget.ref === PRODUCTION_PROJECT) {
  targetProblems.push(`FAIL TEST_DATABASE_URL: targets the Production project (${PRODUCTION_PROJECT}). Test writes would hit real data.`);
}
if (productionTarget.ref === QA_TEST_PROJECT) {
  targetProblems.push(`FAIL PRODUCTION_DATABASE_URL: targets the QA/Test project (${QA_TEST_PROJECT}); environments are swapped.`);
}
if (testTarget.ref && testTarget.ref === productionTarget.ref) {
  targetProblems.push(`FAIL TEST_DATABASE_URL and PRODUCTION_DATABASE_URL: both resolve to the same project (${testTarget.ref}).`);
}
if (targetProblems.length > 0) {
  for (const problem of targetProblems) console.error(problem);
  process.exit(1);
}

if (existsSync(examplePath)) {
  const example = readFileSync(examplePath, 'utf8');
  const url = example.match(/^\s*VITE_SUPABASE_URL\s*=\s*(.+)$/m)?.[1]?.trim();
  const key = example.match(/^\s*VITE_SUPABASE_PUBLISHABLE_KEY\s*=\s*(.+)$/m)?.[1]?.trim();
  if (url !== 'https://YOUR_SUPABASE_PROJECT_REF.supabase.co' || key !== 'YOUR_SUPABASE_PUBLISHABLE_KEY') {
    console.error('FAIL .env.example: placeholders only; never commit project URLs or keys.');
    process.exit(1);
  }
}
if (!existsSync(localPath)) {
  console.log('Environment isolation OK: no local database configuration.');
  process.exit(0);
}
const content = readFileSync(localPath, 'utf8');
const rawUrl = content.match(/^\s*VITE_SUPABASE_URL\s*=\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
const key = content.match(/^\s*VITE_SUPABASE_PUBLISHABLE_KEY\s*=\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
if (!rawUrl || !key || key.length < 20 || /service[_-]?role|secret/i.test(key) || key === 'YOUR_SUPABASE_PUBLISHABLE_KEY') {
  console.error('FAIL .env.local: a valid browser-safe publishable key and URL are required.');
  process.exit(1);
}
let ref = '';
try {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || parsed.port || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error();
  ref = parsed.hostname.toLowerCase().match(/^([a-z0-9]{20})\.supabase\.co$/)?.[1] ?? '';
  if (!ref) throw new Error();
} catch {
  console.error('FAIL .env.local: use an exact HTTPS Supabase project URL without credentials or extra path.');
  process.exit(1);
}
if (ref === PRODUCTION_PROJECT) {
  console.error('FAIL .env.local: Production is forbidden for local development.');
  process.exit(1);
}
if (ref !== QA_TEST_PROJECT) {
  console.error('FAIL .env.local: only the approved QA/Test project is permitted.');
  process.exit(1);
}
if (process.env.MSF_ALLOW_QA_TEST_DATABASE !== '1') {
  console.error('FAIL .env.local: QA/Test requires MSF_ALLOW_QA_TEST_DATABASE=1 explicit opt-in.');
  process.exit(1);
}
console.log('Environment isolation OK: explicit QA/Test opt-in; Production remains forbidden.');
