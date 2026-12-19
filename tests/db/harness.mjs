import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const migrationsDir = join(root, 'supabase', 'migrations');

// These migrations assert facts about Manager.io data that only exists in the
// live project. They cannot be replayed on an empty disposable database.
export const DATA_DEPENDENT_MIGRATIONS = new Set([
  '20261207183000_apply_manager_inventory_warehouse_mapping_and_open_jobs.sql',
  '20261207191000_hold_negative_zipper_opening_balance.sql',
  '20261207220000_convert_legacy_manager_orders_to_subcontract_jobs.sql',
  '20261207230000_restore_completed_legacy_subcontract_acceptance.sql',
]);

const POST_SHIM_AT = '20261208041000_consolidate_quality_read_policies.sql';
const ADMIN_ID = 'bb66d16a-a0b4-4504-b63a-d1f3d62e589b';

export async function createTestDb() {
  const db = new PGlite();
  await db.exec(readFileSync(join(here, 'shims.sql'), 'utf8'));

  const files = readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();
  for (const file of files) {
    if (DATA_DEPENDENT_MIGRATIONS.has(file)) continue;
    if (file.startsWith(POST_SHIM_AT)) {
      await db.exec(readFileSync(join(here, 'shims-post.sql'), 'utf8'));
    }

    // pgcrypto is unavailable in the WASM engine; gen_random_uuid() is core in PG13+.
    const sql = readFileSync(join(migrationsDir, file), 'utf8')
      .replace(/^\s*create extension if not exists pgcrypto;\s*$/gim, '-- shimmed');

    try {
      await db.transaction(async tx => {
        await tx.exec(sql);
        if (file.startsWith('20261204085942_initial_schema')) {
          await tx.exec(`
            insert into public.currencies(code,name_ar,name_en)
            values('EGP','جنيه مصري','Egyptian Pound') on conflict do nothing;
            insert into public.profiles(id,display_name,preferred_language)
            values('${ADMIN_ID}','Admin','ar') on conflict (id) do nothing;
          `);
        }
      });
    } catch (error) {
      throw new Error(`Migration ${file} failed: ${error.message}; code=${error.code ?? 'n/a'}; position=${error.position ?? 'n/a'}; detail=${error.detail ?? 'n/a'}; hint=${error.hint ?? 'n/a'}`);
    }
  }
  return db;
}

export async function asUser(db, userId) {
  await db.exec('reset role');
  await db.exec(`set role authenticated`);
  await db.exec(`select set_config('request.jwt.claim.sub', '${userId}', false)`);
}

export async function asSuperuser(db) {
  await db.exec('reset role');
  await db.exec("select set_config('request.jwt.claim.sub', '', false)");
}

export async function expectReject(fn, label, code) {
  try {
    await fn();
  } catch (error) {
    if (code && String(error.code ?? '') !== code) {
      throw new Error(`${label}: expected SQLSTATE ${code}, got ${error.code}: ${error.message}`);
    }
    return;
  }
  throw new Error(`${label}: expected rejection but the operation succeeded`);
}

export { ADMIN_ID };
