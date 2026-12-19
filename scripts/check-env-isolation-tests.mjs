#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const guardScript = new URL('./check-env-isolation.mjs', import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), 'msf-env-isolation-'));
const template = [
  '# local template',
  'VITE_SUPABASE_URL=https://YOUR_SUPABASE_PROJECT_REF.supabase.co',
  'VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY',
  '',
].join('\n');

function runCase(name, { url, key, example = template, omitLocal = false, allowQaTest = false }) {
  const cwd = join(root, name);
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(cwd, '.env.example'), example);
  if (!omitLocal) {
    writeFileSync(join(cwd, '.env.local'), [
      `VITE_SUPABASE_URL=${url ?? ''}`,
      `VITE_SUPABASE_PUBLISHABLE_KEY=${key ?? ''}`,
      '',
    ].join('\n'));
  }
  return spawnSync(process.execPath, [guardScript], { cwd, encoding: 'utf8', env: { ...process.env, MSF_ALLOW_QA_TEST_DATABASE: allowQaTest ? '1' : '' } });
}

try {
  const noLocal = runCase('no-local', { omitLocal: true });
  assert.equal(noLocal.status, 0, `No local config should be safe: ${noLocal.stderr}`);

  const production = runCase('production', {
    url: 'https://kgnucuzqiauufyiageez.supabase.co',
    key: 'sb_publishable_12345678901234567890',
  });
  assert.notEqual(production.status, 0, 'Production project must be rejected');

  const legacyTest = runCase('legacy-test', {
    url: 'https://zscquwqjcjdzswbwzvsc.supabase.co',
    key: 'sb_publishable_12345678901234567890',
  });
  assert.notEqual(legacyTest.status, 0, 'QA/Test must require explicit opt-in');

  const approvedQaTest = runCase('approved-qa-test', {
    url: 'https://zscquwqjcjdzswbwzvsc.supabase.co',
    key: 'sb_publishable_12345678901234567890',
    allowQaTest: true,
  });
  assert.equal(approvedQaTest.status, 0, `QA/Test should pass only with explicit opt-in: ${approvedQaTest.stderr}`);

  const approvedCandidate = runCase('non-production', {
    url: 'https://abcdefghijklmnopqrst.supabase.co',
    key: 'sb_publishable_12345678901234567890',
  });
  assert.equal(approvedCandidate.status, 0, `Exact non-production project URL should pass: ${approvedCandidate.stderr}`);

  const spoofedHost = runCase('spoofed-host', {
    url: 'https://abcdefghijklmnopqrst.supabase.co.attacker.example',
    key: 'sb_publishable_12345678901234567890',
  });
  assert.notEqual(spoofedHost.status, 0, 'Spoofed hostname must be rejected');
  const credentialUrl = runCase('credential-url', {
    url: 'https://user:password@abcdefghijklmnopqrst.supabase.co',
    key: 'sb_publishable_12345678901234567890',
  });
  assert.notEqual(credentialUrl.status, 0, 'URL credentials must be rejected');

  const shortRef = runCase('short-ref', {
    url: 'https://short.supabase.co',
    key: 'sb_publishable_12345678901234567890',
  });
  assert.notEqual(shortRef.status, 0, 'Non-project hostname must be rejected');

  const secretKey = runCase('secret-key', {
    url: 'https://abcdefghijklmnopqrst.supabase.co',
    key: 'service_role_secret_12345678901234567890',
  });
  assert.notEqual(secretKey.status, 0, 'Secret/service_role key must be rejected');

  const liveTemplate = runCase('live-template', {
    omitLocal: true,
    example: '# invalid template\nVITE_SUPABASE_URL=https://kgnucuzqiauufyiageez.supabase.co\nVITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_realvalue\n',
  });
  assert.notEqual(liveTemplate.status, 0, '.env.example must never contain live credentials');

  console.log('Environment isolation tests passed (no config, Production rejection, QA/Test explicit opt-in, exact non-production host, spoofed host, invalid key, and secret-free template).');
} finally {
  rmSync(root, { recursive: true, force: true });
}
