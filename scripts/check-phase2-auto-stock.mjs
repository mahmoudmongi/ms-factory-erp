import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const migration = read("../supabase/migrations/20261209090000_phase2_auto_stock_effect.sql");
const sales = read("../src/modules/trading/SalesInvoicePage.tsx");
const purchase = read("../src/modules/trading/PurchaseInvoicePage.tsx");
const types = read("../src/lib/database.types.ts");

// 1) Both private implementations and public wrappers accept the new flag with a safe default.
for (const fn of ["create_sales_invoice_one_step_impl", "create_purchase_invoice_one_step_impl"]) {
  const re = new RegExp(
    "create or replace function private\\." + fn + "\\([\\s\\S]*?p_auto_stock_effect boolean default true[\\s\\S]*?\\) returns uuid",
  );
  assert.match(migration, re, fn + " must accept p_auto_stock_effect boolean default true");
}
for (const fn of ["create_sales_invoice_one_step", "create_purchase_invoice_one_step"]) {
  const re = new RegExp(
    "create or replace function public\\." + fn + "\\([\\s\\S]*?p_auto_stock_effect boolean default true",
  );
  assert.match(migration, re, fn + " public wrapper must accept p_auto_stock_effect");
}

// 2) Old 9-argument signatures are dropped to avoid an ambiguous overload.
for (const sig of [
  "public.create_sales_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb)",
  "private.create_sales_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb)",
  "public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb)",
  "private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb)",
]) {
  assert.ok(migration.includes("drop function if exists " + sig + ";"), "missing drop for " + sig);
}

// 3) Posting (stock + journal) happens only when the flag is ON.
assert.match(migration, /if v_auto_stock then\s+perform private\.post_sales_invoice_impl\(v_invoice_id\);\s+end if;/);
assert.match(migration, /if v_auto_stock then\s+perform private\.post_purchase_invoice_impl\(v_invoice_id\);\s+end if;/);
assert.match(migration, /if v_auto_stock and \(/);
assert.match(migration, /Direct sales invoice \(draft, no stock effect\)/);
assert.match(migration, /Direct purchase invoice \(draft, no stock effect\)/);

// 4) UI: default ON (while remembering the user's last explicit choice), checkbox above the warehouse, flag passed to the RPC, distinct draft notice.
assert.match(sales, /auto_stock_effect:readInvoicePostImmediately\(true\)/);
assert.match(purchase, /auto_stock_effect:readInvoicePostImmediately\(true\)/);
assert.match(sales, /rememberInvoicePostImmediately\(checked\)/);
assert.match(purchase, /rememberInvoicePostImmediately\(checked\)/);
assert.match(sales, /p_auto_stock_effect:oneStepDraft\.auto_stock_effect/);
assert.match(purchase, /p_auto_stock_effect:oneStepDraft\.auto_stock_effect/);
assert.match(sales, /one-step-auto-stock/);
assert.match(purchase, /one-step-auto-stock/);
assert.match(sales, /oneStepDraft\.auto_stock_effect\?t\.oneStepPosted:t\.oneStepDraftSaved/);
assert.match(purchase, /oneStepDraft\.auto_stock_effect\?t\.oneStepPosted:t\.oneStepDraftSaved/);
assert.match(sales, /oneStepDraftSaved:"تم حفظ فاتورة البيع كمسودة/);
assert.match(sales, /oneStepDraftSaved:"Sales invoice was saved as a draft/);
assert.match(purchase, /oneStepDraftSaved:"تم حفظ فاتورة المورد كمسودة/);
assert.match(purchase, /oneStepDraftSaved:"Supplier invoice was saved as a draft/);

// 5) Generated TypeScript types expose the optional RPC argument.
assert.equal((types.match(/p_auto_stock_effect\?: boolean/g) ?? []).length, 2);

console.log("Phase 2 auto-stock contract passed: draft-only OFF, immediate posted ON, UI flag and types aligned.");
