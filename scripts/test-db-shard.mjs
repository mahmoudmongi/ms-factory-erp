#!/usr/bin/env node
// Splits tests/db/*.test.mjs into balanced shards for parallel CI jobs.
// Weights are measured seconds per file from a full `npm run test:db` run plus the
// per-file cost of replaying every migration (MIGRATION_REPLAY_SECONDS). Re-measure
// when a suite changes materially; unknown files fall back to FALLBACK_SECONDS.

import { readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = join(root, 'tests', 'db');

const MIGRATION_REPLAY_SECONDS = 3.7;
const FALLBACK_SECONDS = 8;

// Measured 2026-12-25 on a 4 vCPU runner (`npm run test:db`, 160 tests, 778s total).
const WEIGHTS = {
  'accounting.test.mjs': 57.4,
  'accounting-2.test.mjs': 56.6,
  'accounting-3.test.mjs': 56.5,
  'accounting-4.test.mjs': 56.6,
  'report-aggregates.test.mjs': 61.6,
  'report-aggregates-2.test.mjs': 57.8,
  'expense-voucher.test.mjs': 49.9,
  'operations.test.mjs': 46.6,
  'operations-2.test.mjs': 46.3,
  'settlement-rpc.test.mjs': 39.6,
  'hr_payroll.test.mjs': 34.9,
  'manufacturing-unit-cost.test.mjs': 20.1,
  'quotations.test.mjs': 19.6,
  'returns.test.mjs': 18.7,
  'draft-edit-reason.test.mjs': 16.5,
  'server-aggregation-c3.test.mjs': 15.3,
  'rls-permissions.test.mjs': 15.0,
  'wallets.test.mjs': 12.1,
  'product-balances-rpc.test.mjs': 10.6,
  'full-cost.test.mjs': 10.4,
  'draft-mutation-invoker-security.test.mjs': 7.0,
  'notifications.test.mjs': 6.2,
  'frontend-schema-contract.test.mjs': 6.1,
  'table-privileges.test.mjs': 6.1,
  'wallet-journal-reclass.test.mjs': 5.9,
  'fifo-aging.test.mjs': 5.8,
  'product-classification.test.mjs': 5.8,
  'sales-return-delivery-units.test.mjs': 5.8,
  'login-rate-limit.test.mjs': 5.7,
  'production-notes.test.mjs': 5.7,
  'external-production-stage-guards.test.mjs': 5.6,
  'manager-cost-import-review.test.mjs': 5.5,
  'final-parity-contracts.test.mjs': 5.2,
  'financial-period-renewal.test.mjs': 21.0,
};

function parseArgs(argv) {
  const args = { group: 1, of: 1, print: false };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--print') args.print = true;
    else if (value === '--group') args.group = Number(argv[++i]);
    else if (value === '--of') args.of = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${value}`);
  }
  if (!Number.isInteger(args.of) || args.of < 1) throw new Error('--of must be a positive integer');
  if (!Number.isInteger(args.group) || args.group < 1 || args.group > args.of) {
    throw new Error('--group must be between 1 and --of');
  }
  return args;
}

function plan(of) {
  const files = readdirSync(testsDir).filter(name => name.endsWith('.test.mjs')).sort();
  const unknown = files.filter(name => !(name in WEIGHTS));
  const weighted = files
    .map(name => ({ name, seconds: (WEIGHTS[name] ?? FALLBACK_SECONDS) + MIGRATION_REPLAY_SECONDS }))
    .sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name));
  const shards = Array.from({ length: of }, () => ({ files: [], seconds: 0 }));
  for (const entry of weighted) {
    const target = shards.reduce((min, shard) => (shard.seconds < min.seconds ? shard : min), shards[0]);
    target.files.push(entry.name);
    target.seconds += entry.seconds;
  }
  return { shards: shards.map(shard => ({ ...shard, seconds: Math.round(shard.seconds) })), unknown };
}

const args = parseArgs(process.argv.slice(2));
const { shards, unknown } = plan(args.of);

if (args.print) {
  shards.forEach((shard, index) => {
    console.log(`shard ${index + 1}/${args.of} ~${shard.seconds}s: ${shard.files.join(' ')}`);
  });
  if (unknown.length) console.log(`unmeasured (${FALLBACK_SECONDS}s default): ${unknown.join(' ')}`);
  process.exit(0);
}

const selected = shards[args.group - 1];
if (!selected.files.length) {
  console.log(`Shard ${args.group}/${args.of} is empty; nothing to run.`);
  process.exit(0);
}
console.log(`Shard ${args.group}/${args.of} (~${selected.seconds}s): ${selected.files.join(' ')}`);
if (unknown.length) console.log(`Warning: unmeasured files use ${FALLBACK_SECONDS}s: ${unknown.join(' ')}`);

const child = spawn(process.execPath, ['--test', ...selected.files.map(name => join('tests', 'db', name))], {
  cwd: root,
  stdio: 'inherit',
});
child.on('exit', code => process.exit(code ?? 1));
