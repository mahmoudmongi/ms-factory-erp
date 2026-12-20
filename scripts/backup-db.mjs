#!/usr/bin/env node
// MS Factory ERP — automated Production database backup.
//
// Dumps the Supabase Postgres database with pg_dump (custom format),
// writes a SHA-256 manifest next to the dump, and uploads both to a
// private Backblaze B2 bucket over the S3-compatible API (via AWS CLI).
// Secrets come ONLY from environment variables — never commit them:
//   DATABASE_URL   Supabase direct connection or project-scoped Session Pooler URL
//   B2_BUCKET      private bucket name
//   B2_KEY_ID      Backblaze B2 application key ID (scoped to the bucket)
//   B2_APP_KEY     Backblaze B2 application key secret
//   B2_REGION      exact Backblaze bucket region
// Options:
//   --dry-run          validate configuration and print the plan, no connect
//   --local-only       keep dump+manifest locally, skip the B2 upload
//   --out-dir <dir>    local output directory (default: backups-local)
//   --retain-days <n>  delete B2 backups older than n days (default: 30)
// See docs/BACKUP_RUNBOOK.md for setup and restore instructions.
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';

const args = process.argv.slice(2);
const hasFlag = (flag) => args.includes(flag);
const flagValue = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : undefined;
};

const dryRun = hasFlag('--dry-run');
const localOnly = hasFlag('--local-only');
const outDir = flagValue('--out-dir') || process.env.BACKUP_DIR || 'backups-local';
const retainDays = Number(flagValue('--retain-days') || process.env.RETAIN_DAYS || 30);
const label = process.env.BACKUP_LABEL || 'production';
const databaseUrl = process.env.DATABASE_URL || process.env.PRODUCTION_DATABASE_URL || '';
const expectedProjectRef = process.env.EXPECTED_SUPABASE_PROJECT_REF || '';
const b2 = {
  bucket: process.env.B2_BUCKET || '',
  keyId: process.env.B2_KEY_ID || '',
  appKey: process.env.B2_APP_KEY || '',
  region: process.env.B2_REGION || '',
};
b2.endpoint = process.env.B2_ENDPOINT || `https://s3.${b2.region}.backblazeb2.com`;
const pgDumpBin = process.env.PG_DUMP_BIN || 'pg_dump';
const pgRestoreBin = process.env.PG_RESTORE_BIN || 'pg_restore';
const awsCliBin = process.env.AWS_CLI_BIN || 'aws';

function run(cmd, cmdArgs, opts = {}) {
  return spawnSync(cmd, cmdArgs, { encoding: 'utf8', ...opts });
}
function redact(url) {
  return String(url).replace(/\/\/([^:]*):[^@]*@/, '//$1:***@');
}

function isExpectedSupabaseTarget(connectionString, projectRef) {
  if (!/^[a-z0-9]{20}$/.test(projectRef)) return false;
  const parsed = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) return false;

  const hostname = parsed.hostname.toLowerCase();
  const username = decodeURIComponent(parsed.username || '');
  const directHost = `db.${projectRef}.supabase.co`;
  const poolerHost = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(hostname);
  return hostname === directHost || (poolerHost && username === `postgres.${projectRef}`);
}

const stamp = new Date().toISOString().replace('T', '-').slice(0, 19).replace(/:/g, '-');
const base = `ms-factory-erp-${label}-${stamp}`;
const dumpPath = join(outDir, `${base}.dump`);
const manifestPath = join(outDir, `${base}.manifest.json`);

console.log(`Backup plan: label=${label}`);
console.log(`  database : ${databaseUrl ? redact(databaseUrl) : '(missing DATABASE_URL)'}`);
console.log(`  dump     : ${dumpPath}`);
console.log(`  manifest : ${manifestPath}`);
console.log(`  target   : ${localOnly ? 'local only' : `s3://${b2.bucket || '(missing B2_BUCKET)'}/backups/${basename(dumpPath)} via ${b2.endpoint}`}`);
console.log(`  retention: ${retainDays} days`);

const missing = [];
if (!databaseUrl) missing.push('PRODUCTION_DATABASE_URL — Production Supabase connection string');
if (!expectedProjectRef) missing.push('EXPECTED_SUPABASE_PROJECT_REF — required project safety guard');
if (databaseUrl && expectedProjectRef) {
  try {
    if (!isExpectedSupabaseTarget(databaseUrl, expectedProjectRef)) {
      console.error(`Refusing: connection string host/user does not exactly identify expected Production project ${expectedProjectRef}.`);
      process.exit(1);
    }
  } catch {
    console.error('Refusing: DATABASE_URL is not a valid PostgreSQL URL.');
    process.exit(1);
  }
}
if (!localOnly) {
  if (!b2.bucket) missing.push('B2_BUCKET — private Backblaze B2 bucket name');
  if (!b2.keyId) missing.push('B2_KEY_ID — B2 application key ID');
  if (!b2.appKey) missing.push('B2_APP_KEY — B2 application key secret');
  if (!b2.region) missing.push('B2_REGION — exact Backblaze bucket region');
}
const pgVersion = run(pgDumpBin, ['--version']);
const pgDumpOk = !pgVersion.error && pgVersion.status === 0;
if (!pgDumpOk) missing.push(`pg_dump not found (install PostgreSQL client tools; looked for "${pgDumpBin}")`);
const pgRestoreVersion = run(pgRestoreBin, ['--version']);
const pgRestoreOk = !pgRestoreVersion.error && pgRestoreVersion.status === 0;
if (!pgRestoreOk) missing.push(`pg_restore not found (install PostgreSQL client tools; looked for "${pgRestoreBin}")`);

if (!Number.isInteger(retainDays) || retainDays < 0) missing.push('RETAIN_DAYS — must be a non-negative integer');

if (missing.length) {
  console.error(`\nMissing configuration:\n - ${missing.join('\n - ')}`);
  if (dryRun) {
    console.log('\nDry run only — not connecting. Set the values above (see docs/BACKUP_RUNBOOK.md).');
    process.exit(1);
  }
  process.exit(1);
}
if (dryRun) {
  console.log('\nDry run: configuration looks complete. Re-run without --dry-run to take the backup.');
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });

console.log('\nRunning pg_dump (custom format)...');
const dump = run(pgDumpBin, ['-Fc', '--no-owner', '--no-privileges', '--file', dumpPath, databaseUrl]);
if (dump.status !== 0) {
  console.error('pg_dump failed:');
  console.error((dump.stderr || '').trim());
  process.exit(1);
}
if (!existsSync(dumpPath) || statSync(dumpPath).size === 0) {
  console.error(`pg_dump produced no file at ${dumpPath}`);
  process.exit(1);
}
const sizeBytes = statSync(dumpPath).size;
console.log(`Dump written: ${dumpPath} (${sizeBytes} bytes)`);

const sha256 = await new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  const stream = createReadStream(dumpPath);
  stream.on('data', (chunk) => hash.update(chunk));
  stream.on('error', reject);
  stream.on('end', () => resolve(hash.digest('hex')));
});

const restoreList = run(pgRestoreBin, ['--list', dumpPath]);
if (restoreList.error || restoreList.status !== 0) {
  console.error('pg_restore --list could not validate the backup archive:');
  console.error((restoreList.stderr || restoreList.stdout || '').trim());
  process.exit(1);
}
const tocEntries = String(restoreList.stdout || '').split('\n').filter(Boolean).length;
if (tocEntries < 2) {
  console.error('pg_restore --list returned an empty or invalid archive table of contents.');
  process.exit(1);
}
const gitShaRun = run('git', ['rev-parse', 'HEAD']);
const gitSha = process.env.GITHUB_SHA
  || (!gitShaRun.error && gitShaRun.status === 0 ? String(gitShaRun.stdout).trim() : null);

const manifest = {
  database_label: label,
  supabase_project_ref: expectedProjectRef,
  database_url_redacted: redact(databaseUrl),
  created_at: new Date().toISOString(),
  file: basename(dumpPath),
  size_bytes: sizeBytes,
  sha256,
  pg_dump_version: String(pgVersion.stdout || '').trim().split('\n')[0] || null,
  toc_entries: tocEntries,
  git_sha: gitSha,
  retain_days: retainDays,
};
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`Manifest written: ${manifestPath} (sha256=${sha256})`);

if (!localOnly) {
  const awsVersion = run(awsCliBin, ['--version']);
  if (awsVersion.error || awsVersion.status !== 0) {
    console.error('\nAWS CLI not found or not executable — needed for the B2 S3 upload. Install it, or re-run with --local-only.');
    console.error(awsVersion.error?.message || String(awsVersion.stderr || awsVersion.stdout || '').trim());
    process.exit(1);
  }
  const awsEnv = {
    ...process.env,
    AWS_ACCESS_KEY_ID: b2.keyId,
    AWS_SECRET_ACCESS_KEY: b2.appKey,
    AWS_DEFAULT_REGION: b2.region,
    AWS_REGION: b2.region,
  };
  const upload = (localPath, key) => {
    console.log(`Uploading ${basename(localPath)} → s3://${b2.bucket}/${key}`);
    const r = run(awsCliBin, ['s3', 'cp', localPath, `s3://${b2.bucket}/${key}`, '--endpoint-url', b2.endpoint], { env: awsEnv });
    if (r.status !== 0) {
      console.error(`Upload failed for ${localPath}:`);
      console.error((r.stderr || r.stdout || '').trim());
      process.exit(1);
    }
  };
  upload(dumpPath, `backups/${basename(dumpPath)}`);
  upload(manifestPath, `backups/${basename(manifestPath)}`);

  const verifyUploadedSize = (localPath) => {
    const key = `backups/${basename(localPath)}`;
    const head = run(awsCliBin, [
      's3api', 'head-object', '--bucket', b2.bucket, '--key', key,
      '--endpoint-url', b2.endpoint, '--query', 'ContentLength', '--output', 'text',
    ], { env: awsEnv });
    const remoteSize = Number(String(head.stdout || '').trim());
    const localSize = statSync(localPath).size;
    if (head.error || head.status !== 0 || !Number.isFinite(remoteSize) || remoteSize !== localSize) {
      console.error(`Remote verification failed for s3://${b2.bucket}/${key}; local size=${localSize}, remote size=${String(head.stdout || '').trim() || 'unavailable'}.`);
      process.exit(1);
    }
    console.log(`Verified remote object size: ${key} (${remoteSize} bytes)`);
  };
  verifyUploadedSize(dumpPath);
  verifyUploadedSize(manifestPath);

  if (retainDays > 0) {
    console.log(`Pruning backups older than ${retainDays} day(s)...`);
    const list = run(awsCliBin, ['s3', 'ls', `s3://${b2.bucket}/backups/`, '--recursive', '--endpoint-url', b2.endpoint], { env: awsEnv });
    if (list.error || list.status !== 0) {
      console.error('Backup retention failed: could not list remote B2 objects; refusing to report a fully successful backup run.');
      console.error((list.stderr || list.stdout || list.error?.message || '').trim());
      process.exit(1);
    }
    const cutoff = Date.now() - retainDays * 24 * 60 * 60 * 1000;
    for (const line of String(list.stdout || '').split('\n')) {
      const m = line.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s+\d+\s+(.+)$/);
      if (!m) continue;
      const when = new Date(`${m[1]}T${m[2]}Z`).getTime();
      if (when < cutoff) {
        console.log(`  deleting ${m[4]}`);
        const deletion = run(awsCliBin, ['s3', 'rm', `s3://${b2.bucket}/${m[4]}`, '--endpoint-url', b2.endpoint], { env: awsEnv });
        if (deletion.error || deletion.status !== 0) {
          console.error(`Backup retention failed: could not delete expired object ${m[4]}.`);
          console.error((deletion.stderr || deletion.stdout || deletion.error?.message || '').trim());
          process.exit(1);
        }
      }
    }
  }
}

console.log('\nBackup completed successfully.');
