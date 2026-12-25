#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-env-isolation.mjs');
const root = mkdtempSync(join(tmpdir(), 'msf-env-isolation-'));
const template = 'VITE_SUPABASE_URL=https://YOUR_SUPABASE_PROJECT_REF.supabase.co\nVITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY\n';
const POOLER = 'aws-0-eu-central-1.pooler.supabase.com:5432';
const productionDbUrl = `postgresql://postgres.zscquwqjcjdzswbwzvsc:${encodeURIComponent('p@ss')}@${POOLER}/postgres`;
const testDbUrl = `postgresql://postgres.kgnucuzqiauufyiageez:${encodeURIComponent('p@ss')}@${POOLER}/postgres`;
const productionDirectUrl = `postgresql://postgres:${encodeURIComponent('p@ss')}@db.zscquwqjcjdzswbwzvsc.supabase.co:5432/postgres`;
function run(name, url, key, optIn = false, example = template, databaseEnv = {}) {
  const cwd = join(root, name); mkdirSync(cwd, { recursive: true });
  writeFileSync(join(cwd, '.env.example'), example);
  if (url !== null) writeFileSync(join(cwd, '.env.local'), `VITE_SUPABASE_URL=${url}\nVITE_SUPABASE_PUBLISHABLE_KEY=${key}\n`);
  return spawnSync(process.execPath, [script], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      MSF_ALLOW_QA_TEST_DATABASE: optIn ? '1' : '',
      TEST_DATABASE_URL: '',
      PRODUCTION_DATABASE_URL: '',
      ...databaseEnv,
    },
  });
}
const testUrl = 'https://kgnucuzqiauufyiageez.supabase.co';
const key = 'sb_publishable_12345678901234567890';
try {
  assert.equal(run('no-local', null).status, 0);
  assert.notEqual(run('production', 'https://zscquwqjcjdzswbwzvsc.supabase.co', 'sb_publishable_12345678901234567890', true).status, 0);
  assert.notEqual(run('test-no-optin', testUrl, key).status, 0);
  assert.equal(run('test-optin', testUrl, key, true).status, 0);
  assert.notEqual(run('other-project', 'https://abcdefghijklmnopqrst.supabase.co', key, true).status, 0);
  assert.notEqual(run('spoofed-host', 'https://abcdefghijklmnopqrst.supabase.co.attacker.example', key, true).status, 0);
  assert.notEqual(run('credential-url', 'https://user:pass@kgnucuzqiauufyiageez.supabase.co', key, true).status, 0);
  assert.notEqual(run('secret-key', testUrl, 'service_role_secret_12345678901234567890', true).status, 0);
  assert.notEqual(run('live-template', null, null, false, 'VITE_SUPABASE_URL=https://zscquwqjcjdzswbwzvsc.supabase.co\nVITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_livevalue\n').status, 0);

  // Database targets: the 2026-12-25 incident had TEST_DATABASE_URL on the Production project.
  const both = { TEST_DATABASE_URL: testDbUrl, PRODUCTION_DATABASE_URL: productionDbUrl };
  assert.equal(run('db-distinct', testUrl, key, true, template, both).status, 0);
  const shared = run('db-same-project', testUrl, key, true, template, { TEST_DATABASE_URL: productionDbUrl, PRODUCTION_DATABASE_URL: productionDbUrl });
  assert.notEqual(shared.status, 0);
  assert.match(shared.stderr, /same project \(zscquwqjcjdzswbwzvsc\)/);
  const testOnProduction = run('db-test-on-production', testUrl, key, true, template, { TEST_DATABASE_URL: productionDbUrl });
  assert.notEqual(testOnProduction.status, 0);
  assert.match(testOnProduction.stderr, /TEST_DATABASE_URL: targets the Production project/);
  assert.notEqual(run('db-swapped', testUrl, key, true, template, { TEST_DATABASE_URL: productionDbUrl, PRODUCTION_DATABASE_URL: testDbUrl }).status, 0);
  assert.notEqual(run('db-direct-host', null, key, true, template, { TEST_DATABASE_URL: productionDirectUrl }).status, 0);
  assert.notEqual(run('db-production-on-test', null, key, true, template, { PRODUCTION_DATABASE_URL: testDbUrl }).status, 0);
  assert.equal(run('db-local-postgres', null, key, true, template, { TEST_DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/postgres' }).status, 0);
  const noSecretsInOutput = run('db-leak-check', testUrl, key, true, template, { TEST_DATABASE_URL: productionDbUrl }).stderr;
  assert.ok(!noSecretsInOutput.includes('p%40ss') && !noSecretsInOutput.includes('pooler.supabase.com'), 'output must not echo connection URLs');
  console.log('Environment isolation tests passed.');
} finally { rmSync(root, { recursive: true, force: true }); }
