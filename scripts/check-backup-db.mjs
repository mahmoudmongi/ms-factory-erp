#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const projectRef = 'kgnucuzqiauufyiageez';
const script = new URL('./backup-db.mjs', import.meta.url);
const node = process.execPath;

function runBackup({ databaseUrl, extraEnv = {}, args = ['--dry-run', '--local-only'] } = {}) {
  const env = { ...process.env };
  for (const key of [
    'DATABASE_URL','PRODUCTION_DATABASE_URL','EXPECTED_SUPABASE_PROJECT_REF',
    'B2_BUCKET','B2_KEY_ID','B2_APP_KEY','B2_REGION','PG_DUMP_BIN','PG_RESTORE_BIN','RETAIN_DAYS',
  ]) delete env[key];
  Object.assign(env, {
    EXPECTED_SUPABASE_PROJECT_REF: projectRef,
    PG_DUMP_BIN: node,
    PG_RESTORE_BIN: node,
    ...extraEnv,
  });
  if (databaseUrl !== undefined) env.DATABASE_URL = databaseUrl;
  return spawnSync(node, [script.pathname, ...args], { encoding: 'utf8', env });
}

const direct = runBackup({
  databaseUrl: `postgresql://postgres:dummy@db.${projectRef}.supabase.co:5432/postgres`,
});
assert.equal(direct.status, 0, `Expected exact direct Supabase host to pass: ${direct.stderr}`);

const pooler = runBackup({
  databaseUrl: `postgresql://postgres.${projectRef}:dummy@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`,
});
assert.equal(pooler.status, 0, `Expected project-scoped Supabase pooler username to pass: ${pooler.stderr}`);

const spoofedHost = runBackup({
  databaseUrl: `postgresql://postgres:dummy@db.${projectRef}.supabase.co.attacker.example:5432/postgres`,
});
assert.notEqual(spoofedHost.status, 0, 'A hostname that merely contains the project ref must be rejected');

const wrongProject = runBackup({
  databaseUrl: 'postgresql://postgres:dummy@db.zscquwqjcjdzswbwzvsc.supabase.co:5432/postgres',
});
assert.notEqual(wrongProject.status, 0, 'A connection string for another Supabase project must be rejected');

const missingDatabase = runBackup();
assert.notEqual(missingDatabase.status, 0, 'Dry-run must fail when Production DATABASE_URL is missing');

const missingRegion = runBackup({
  databaseUrl: `postgresql://postgres:dummy@db.${projectRef}.supabase.co:5432/postgres`,
  args: ['--dry-run'],
  extraEnv: {
    B2_BUCKET: 'private-backups',
    B2_KEY_ID: 'test-key-id',
    B2_APP_KEY: 'test-app-key',
  },
});
assert.notEqual(missingRegion.status, 0, 'Production upload dry-run must require the explicit B2 bucket region');

const invalidRetention = runBackup({
  databaseUrl: `postgresql://postgres:dummy@db.${projectRef}.supabase.co:5432/postgres`,
  extraEnv: { RETAIN_DAYS: 'not-a-number' },
});
assert.notEqual(invalidRetention.status, 0, 'Invalid retention values must fail closed');

console.log('Backup configuration safety checks passed (direct host, pooler, wrong project, spoofed host, missing secrets, region, retention).');

// Exercise the actual dump -> pg_restore --list -> manifest path without a
// network connection. Fake executables ignore the supplied DATABASE_URL.
const tempRoot = mkdtempSync(join(tmpdir(), 'msf-backup-check-'));
try {
  const fakePgDump = join(tempRoot, 'fake-pg-dump');
  const fakePgRestore = join(tempRoot, 'fake-pg-restore');
  writeFileSync(fakePgDump, `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('pg_dump fake 1.0'); process.exit(0); }
const index = args.indexOf('--file');
if (index < 0 || !args[index + 1]) process.exit(2);
writeFileSync(args[index + 1], 'FAKE_CUSTOM_ARCHIVE_BYTES');
`);
  writeFileSync(fakePgRestore, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('pg_restore fake 1.0'); process.exit(0); }
if (args[0] === '--list') {
  if (process.env.FAIL_RESTORE_LIST === '1') { console.error('invalid fake archive'); process.exit(1); }
  console.log('Archive created at test time');
  console.log('TABLE DATA public products');
  process.exit(0);
}
process.exit(2);
`);
  chmodSync(fakePgDump, 0o755);
  chmodSync(fakePgRestore, 0o755);

  const fakeAws = join(tempRoot, 'aws');
  writeFileSync(fakeAws, `#!/usr/bin/env node
const { readFileSync, writeFileSync, statSync } = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('aws-cli fake 1.0'); process.exit(0); }
const statePath = process.env.FAKE_AWS_STATE;
let state = {};
try { state = JSON.parse(readFileSync(statePath, 'utf8')); } catch {}
if (args[0] === 's3' && args[1] === 'cp') {
  const localPath = args[2];
  const target = String(args[3] || '');
  const pathStart = target.startsWith('s3://') ? target.indexOf('/', 5) : -1;
  if (pathStart < 0) process.exit(2);
  const key = target.slice(pathStart + 1);
  state[key] = statSync(localPath).size;
  writeFileSync(statePath, JSON.stringify(state));
  console.log('upload ok');
  process.exit(0);
}
if (args[0] === 's3api' && args[1] === 'head-object') {
  const keyIndex = args.indexOf('--key');
  const key = keyIndex >= 0 ? args[keyIndex + 1] : '';
  if (!(key in state)) process.exit(1);
  const size = state[key] + (process.env.FAKE_AWS_HEAD_MODE === 'mismatch' ? 1 : 0);
  console.log(String(size));
  process.exit(0);
}
if (args[0] === 's3' && args[1] === 'ls') {
  if (process.env.FAKE_AWS_LIST_FAIL === '1') { console.error('fake listing failure'); process.exit(1); }
  if (process.env.FAKE_AWS_LIST_OLD === '1') console.log('2020-01-01 00:00:00 123 backups/old.dump');
  process.exit(0);
}
if (args[0] === 's3' && args[1] === 'rm') {
  if (process.env.FAKE_AWS_DELETE_FAIL === '1') { console.error('fake deletion failure'); process.exit(1); }
  process.exit(0);
}
console.error('unsupported fake aws command');
process.exit(2);
`);
  chmodSync(fakeAws, 0o755);
  const fakeAwsVersion = spawnSync(fakeAws, ['--version'], { encoding: 'utf8' });
  assert.equal(fakeAwsVersion.status, 0, `Expected fake AWS CLI to be executable: ${fakeAwsVersion.stderr || fakeAwsVersion.error?.message || ''}`);

  const validDir = join(tempRoot, 'valid');
  const validArchive = spawnSync(node, [script.pathname, '--local-only', '--out-dir', validDir], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: `postgresql://postgres:dummy@db.${projectRef}.supabase.co:5432/postgres`,
      EXPECTED_SUPABASE_PROJECT_REF: projectRef,
      PG_DUMP_BIN: fakePgDump,
      PG_RESTORE_BIN: fakePgRestore,
      BACKUP_LABEL: 'test',
    },
  });
  assert.equal(validArchive.status, 0, `Expected fake archive validation to pass: ${validArchive.stderr}`);
  const validFiles = readdirSync(validDir);
  const manifestName = validFiles.find((name) => name.endsWith('.manifest.json'));
  const dumpName = validFiles.find((name) => name.endsWith('.dump'));
  assert.ok(manifestName && dumpName, 'Expected both dump and manifest files');
  const manifest = JSON.parse(readFileSync(join(validDir, manifestName), 'utf8'));
  assert.equal(manifest.size_bytes, statSync(join(validDir, dumpName)).size);
  assert.equal(manifest.toc_entries, 2);

  const invalidDir = join(tempRoot, 'invalid-archive');
  const invalidArchive = spawnSync(node, [script.pathname, '--local-only', '--out-dir', invalidDir], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: `postgresql://postgres:dummy@db.${projectRef}.supabase.co:5432/postgres`,
      EXPECTED_SUPABASE_PROJECT_REF: projectRef,
      PG_DUMP_BIN: fakePgDump,
      PG_RESTORE_BIN: fakePgRestore,
      FAIL_RESTORE_LIST: '1',
      BACKUP_LABEL: 'test-invalid',
    },
  });
  assert.notEqual(invalidArchive.status, 0, 'Backup must fail if pg_restore cannot read the archive');
  assert.ok(!readdirSync(invalidDir).some((name) => name.endsWith('.manifest.json')), 'Invalid archive must not receive a manifest or be uploaded');

  const uploadDir = join(tempRoot, 'uploaded');
  const awsState = join(tempRoot, 'fake-aws-state.json');
  const uploadSuccess = spawnSync(node, [script.pathname, '--out-dir', uploadDir, '--retain-days', '0'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      AWS_CLI_BIN: fakeAws,
      DATABASE_URL: `postgresql://postgres:dummy@db.${projectRef}.supabase.co:5432/postgres`,
      EXPECTED_SUPABASE_PROJECT_REF: projectRef,
      PG_DUMP_BIN: fakePgDump,
      PG_RESTORE_BIN: fakePgRestore,
      B2_BUCKET: 'private-backups',
      B2_KEY_ID: 'fake-key-id',
      B2_APP_KEY: 'fake-app-key',
      B2_REGION: 'us-west-001',
      BACKUP_LABEL: 'upload-success',
      FAKE_AWS_STATE: awsState,
    },
  });
  assert.equal(uploadSuccess.status, 0, `Expected fake B2 upload and size verification to pass: ${uploadSuccess.stderr}`);
  const uploadedState = JSON.parse(readFileSync(awsState, 'utf8'));
  assert.equal(Object.keys(uploadedState).length, 2, 'Expected both dump and manifest objects to be uploaded and checked');

  const mismatchDir = join(tempRoot, 'upload-mismatch');
  const uploadMismatch = spawnSync(node, [script.pathname, '--out-dir', mismatchDir, '--retain-days', '0'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      AWS_CLI_BIN: fakeAws,
      DATABASE_URL: `postgresql://postgres:dummy@db.${projectRef}.supabase.co:5432/postgres`,
      EXPECTED_SUPABASE_PROJECT_REF: projectRef,
      PG_DUMP_BIN: fakePgDump,
      PG_RESTORE_BIN: fakePgRestore,
      B2_BUCKET: 'private-backups',
      B2_KEY_ID: 'fake-key-id',
      B2_APP_KEY: 'fake-app-key',
      B2_REGION: 'us-west-001',
      BACKUP_LABEL: 'upload-mismatch',
      FAKE_AWS_STATE: join(tempRoot, 'fake-aws-mismatch-state.json'),
      FAKE_AWS_HEAD_MODE: 'mismatch',
    },
  });
  assert.notEqual(uploadMismatch.status, 0, 'Backup must fail when remote B2 object size differs from local file');
  assert.match(uploadMismatch.stderr, /Remote verification failed/, 'Expected explicit remote size mismatch diagnostic');

  const retentionListFailure = spawnSync(node, [script.pathname, '--out-dir', join(tempRoot, 'retention-list-failure'), '--retain-days', '30'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      AWS_CLI_BIN: fakeAws,
      DATABASE_URL: `postgresql://postgres:dummy@db.${projectRef}.supabase.co:5432/postgres`,
      EXPECTED_SUPABASE_PROJECT_REF: projectRef,
      PG_DUMP_BIN: fakePgDump,
      PG_RESTORE_BIN: fakePgRestore,
      B2_BUCKET: 'private-backups',
      B2_KEY_ID: 'fake-key-id',
      B2_APP_KEY: 'fake-app-key',
      B2_REGION: 'us-west-001',
      BACKUP_LABEL: 'retention-list-failure',
      FAKE_AWS_STATE: join(tempRoot, 'retention-list-state.json'),
      FAKE_AWS_LIST_FAIL: '1',
    },
  });
  assert.notEqual(retentionListFailure.status, 0, 'Backup workflow must fail if remote retention listing fails');
  assert.match(retentionListFailure.stderr, /Backup retention failed: could not list/, 'Expected explicit retention listing failure');

  const retentionDeleteFailure = spawnSync(node, [script.pathname, '--out-dir', join(tempRoot, 'retention-delete-failure'), '--retain-days', '30'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      AWS_CLI_BIN: fakeAws,
      DATABASE_URL: `postgresql://postgres:dummy@db.${projectRef}.supabase.co:5432/postgres`,
      EXPECTED_SUPABASE_PROJECT_REF: projectRef,
      PG_DUMP_BIN: fakePgDump,
      PG_RESTORE_BIN: fakePgRestore,
      B2_BUCKET: 'private-backups',
      B2_KEY_ID: 'fake-key-id',
      B2_APP_KEY: 'fake-app-key',
      B2_REGION: 'us-west-001',
      BACKUP_LABEL: 'retention-delete-failure',
      FAKE_AWS_STATE: join(tempRoot, 'retention-delete-state.json'),
      FAKE_AWS_LIST_OLD: '1',
      FAKE_AWS_DELETE_FAIL: '1',
    },
  });
  assert.notEqual(retentionDeleteFailure.status, 0, 'Backup workflow must fail if deletion of an expired object fails');
  assert.match(retentionDeleteFailure.stderr, /Backup retention failed: could not delete expired object/, 'Expected explicit retention deletion failure');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}

console.log('Backup archive and upload verification checks passed (valid archive, invalid archive rejection, successful fake B2 size verification, and remote size mismatch rejection).');

