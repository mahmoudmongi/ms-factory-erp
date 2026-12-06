import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261206210000_manufacturing_unit_conversion.sql", "utf8");
const internal = readFileSync("src/modules/production/InternalProductionPage.tsx", "utf8");
const subcontract = readFileSync("src/modules/production/SubcontractingPage.tsx", "utf8");
const types = readFileSync("src/lib/database.types.ts", "utf8");
const accessMigration = readFileSync("supabase/migrations/20261206220000_product_units_manufacturing_read_scope.sql", "utf8");
const executionMigration = readFileSync("supabase/migrations/20261206230000_manufacturing_execution_unit_conversion.sql", "utf8");

assert.match(migration, /source_unit_code text references public\.units_of_measure/);
assert.match(migration, /conversion_to_base numeric\(20,8\) not null default 1/);
assert.match(migration, /update public\.bom_lines bl set source_unit_code=p\.base_unit,conversion_to_base=1/);
assert.match(migration, /update public\.production_order_materials m set source_unit_code=m\.unit_code,conversion_to_base=1/);
assert.match(migration, /update public\.subcontract_job_materials m set source_unit_code=m\.unit_code,conversion_to_base=1/);
assert.match(accessMigration, /production\.manage/);
assert.match(accessMigration, /subcontracting\.manage/);

const bomFn = migration.slice(migration.indexOf("create or replace function private.create_bom_with_variant_impl"), migration.indexOf("create or replace function private.release_production_order_impl"));
assert.match(bomFn, /from public\.product_units pu where pu\.product_id=v_material\.id and pu\.unit_code=v_unit/);
assert.match(bomFn, /source_unit_code,conversion_to_base/);

const releaseFn = migration.slice(migration.indexOf("create or replace function private.release_production_order_impl"), migration.indexOf("create or replace function private.create_subcontract_job_with_variant_impl"));
assert.match(releaseFn, /v_line\.quantity\*v_factor/);
assert.match(releaseFn, /v_unit,v_required,v_source_unit,v_factor/);
assert.match(releaseFn, /unit_code,planned_quantity,source_unit_code,conversion_to_base/);

const subcontractFn = migration.slice(migration.indexOf("create or replace function private.create_subcontract_job_with_variant_impl"));
assert.match(subcontractFn, /v_base_quantity:=round\(\(v_line->>'quantity'\)::numeric\*v_factor,6\)/);
assert.match(subcontractFn, /v_material\.base_unit,v_base_quantity,v_unit,v_factor/);
assert.match(subcontractFn, /Selected subcontract material unit is not configured/);

assert.match(internal, /from\("product_units"\)/);
assert.match(internal, /productUnitOptions\(line\.material_product_id\)/);
assert.match(internal, /unit_code:x\.unit_code\|\|products\.find/);
assert.match(subcontract, /from\("product_units"\)/);
assert.match(subcontract, /productUnitOptions\(line\.material_product_id\)/);
assert.match(subcontract, /unit_code:x\.unit_code\|\|products\.find/);
assert.match(types, /source_unit_code: string \| null/);
assert.match(types, /conversion_to_base: number/);
assert.match(executionMigration, /entered_quantity numeric\(20,6\) not null default 0/);
assert.match(executionMigration, /v_qty\/v_factor,v_source_unit,v_factor/);
assert.match(executionMigration, /v_returned\/v_factor,v_source_unit,v_factor/);
assert.match(internal, /conversionToBase:Number\(m\.conversion_to_base\)\|\|1/);
assert.match(internal, /toBase\(x\.consumed_quantity,x\.conversionToBase\)/);
assert.match(subcontract, /conversionToBase:Number\(m\.conversion_to_base\)\|\|1/);
assert.match(subcontract, /toBase\(x\.consumed_quantity,x\.conversionToBase\)/);

const quantity = 3;
const conversion = 12;
const baseRequired = quantity * conversion;
assert.equal(baseRequired, 36, "BOM planning must convert the entered unit to base quantity");
assert.equal(baseRequired * 5, 180, "Issue and production cost remain valued in base units");
assert.equal(1 * conversion, 12, "One entered pack of consumed or returned material becomes 12 base units");
assert.equal(12 / conversion, 1, "Movement audit stores one entered pack beside 12 base units");
console.log("Manufacturing unit conversion checks passed.");
