#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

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
