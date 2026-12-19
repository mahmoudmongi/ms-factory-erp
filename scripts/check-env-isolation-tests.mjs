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
function run(name, url, key, optIn = false, example = template) {
  const cwd = join(root, name); mkdirSync(cwd, { recursive: true });
  writeFileSync(join(cwd, '.env.example'), example);
  if (url !== null) writeFileSync(join(cwd, '.env.local'), `VITE_SUPABASE_URL=${url}\nVITE_SUPABASE_PUBLISHABLE_KEY=${key}\n`);
  return spawnSync(process.execPath, [script], { cwd, encoding: 'utf8', env: { ...process.env, MSF_ALLOW_QA_TEST_DATABASE: optIn ? '1' : '' } });
}
try {
  assert.equal(run('no-local', null).status, 0);
  assert.notEqual(run('production', 'https://kgnucuzqiauufyiageez.supabase.co', 'sb_publishable_12345678901234567890', true).status, 0);
  assert.notEqual(run('test-no-optin', 'https://zscquwqjcjdzswbwzvsc.supabase.co', 'sb_publishable_12345678901234567890').status, 0);
  assert.equal(run('test-optin', 'https://zscquwqjcjdzswbwzvsc.supabase.co', 'sb_publishable_12345678901234567890', true).status, 0);
  assert.notEqual(run('other-project', 'https://abcdefghijklmnopqrst.supabase.co', 'sb_publishable_12345678901234567890', true).status, 0);
  assert.notEqual(run('spoofed-host', 'https://abcdefghijklmnopqrst.supabase.co.attacker.example', 'sb_publishable_12345678901234567890', true).status, 0);
  assert.notEqual(run('credential-url', 'https://user:pass@zscquwqjcjdzswbwzvsc.supabase.co', 'sb_publishable_12345678901234567890', true).status, 0);
  assert.notEqual(run('secret-key', 'https://zscquwqjcjdzswbwzvsc.supabase.co', 'service_role_secret_12345678901234567890', true).status, 0);
  assert.notEqual(run('live-template', null, null, false, 'VITE_SUPABASE_URL=https://kgnucuzqiauufyiageez.supabase.co\nVITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_livevalue\n').status, 0);
  console.log('Environment isolation tests passed.');
} finally { rmSync(root, { recursive: true, force: true }); }
