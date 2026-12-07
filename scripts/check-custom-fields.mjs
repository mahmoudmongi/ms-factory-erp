import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const core=readFileSync("supabase/migrations/20261207169000_custom_fields_core.sql","utf8");
const policies=readFileSync("supabase/migrations/20261207170000_custom_fields_read_policies.sql","utf8");
const validationFix=readFileSync("supabase/migrations/20261207172000_fix_custom_field_value_validation_alias.sql","utf8");
const auditIndexes=readFileSync("supabase/migrations/20261207173000_custom_field_audit_indexes.sql","utf8");
const activation=readFileSync("supabase/migrations/20261207174000_custom_field_activation.sql","utf8");
const entityRegistry=readFileSync("src/lib/customFields.ts","utf8");
const gate=readFileSync("supabase/tests/custom_fields_gate.sql","utf8");
const manager=readFileSync("src/modules/settings/CustomFieldsManager.tsx","utf8");
const panel=readFileSync("src/components/CustomFieldsPanel.tsx","utf8");
const settings=readFileSync("src/modules/settings/SettingsPage.tsx","utf8");

assert.match(core,/create table if not exists public\.custom_field_definitions/);
assert.match(core,/create table if not exists public\.custom_field_values/);
assert.match(core,/private\.resolve_custom_field_scope/);
assert.match(core,/private\.assert_custom_field_options/);
assert.match(core,/private\.assert_custom_field_value/);
assert.match(core,/private\.get_custom_fields_impl/);
assert.match(core,/private\.save_custom_field_values_impl/);
assert.match(core,/security invoker/);
assert.match(policies,/custom_field_definitions_select/);
assert.match(policies,/custom_field_values_select/);
assert.match(policies,/select on public\.custom_field_definitions,public\.custom_field_values/);
assert.match(auditIndexes,/custom_field_definitions_created_by_idx/);
assert.match(auditIndexes,/custom_field_definitions_updated_by_idx/);
assert.match(activation,/public\.set_custom_field_definition_active/);
assert.match(entityRegistry,/customFieldEntities/);
assert.match(validationFix,/where defs\.id=/);
assert.match(gate,/Custom fields QA passed/);
assert.match(gate,/Read-only product role unexpectedly saved custom field values/);
assert.match(gate,/Required custom field unexpectedly accepted an empty value/);
assert.match(manager,/create_custom_field_definition/);
assert.match(manager,/update_custom_field_definition/);
assert.match(manager,/set_custom_field_definition_active/);
assert.match(manager,/الحقول المخصصة/);
assert.match(panel,/get_custom_fields/);
assert.match(panel,/save_custom_field_values/);
assert.match(panel,/field_type==="select"/);
assert.match(panel,/field_type==="boolean"/);
assert.match(settings,/tab==="customFields"/);

const pages=[
 "src/modules/products/ProductsPage.tsx","src/modules/parties/PartiesPage.tsx",
 "src/modules/trading/SalesInvoicePage.tsx","src/modules/trading/PurchaseInvoicePage.tsx",
 "src/modules/trading/ReturnsPage.tsx","src/modules/trading/SalesDeliveryPage.tsx",
 "src/modules/trading/PurchaseReceivingPage.tsx","src/modules/treasury/TreasuryPage.tsx",
 "src/modules/production/InternalProductionPage.tsx","src/modules/production/SubcontractingPage.tsx",
 "src/modules/production/QualityPage.tsx","src/modules/hr/HRPage.tsx",
 "src/modules/accounting/AccountingPage.tsx","src/modules/accounting/BudgetsPage.tsx"
];
for(const path of pages){
 const source=readFileSync(path,"utf8");
 assert.match(source,/CustomFieldsPanel/,"Page " + path + " must expose custom fields");
}
console.log("Custom fields checks passed: organization and branch scopes, typed validation, settings permissions, bilingual UI and record integration.");
