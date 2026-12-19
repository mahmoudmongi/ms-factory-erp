-- Ensure new private implementation functions are owned by the trusted migration owner.
alter function private.create_manual_journal_draft_impl(uuid,uuid,text,date,text,jsonb) owner to postgres;
alter function private.update_draft_invoice_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) owner to postgres;
alter function private.update_draft_trade_document_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) owner to postgres;

-- Harden the existing private implementations as well: all relation and
-- helper references in these bodies are schema-qualified.
alter function private.create_journal_draft_impl(uuid,uuid,text,date,text,jsonb) set search_path = '';
alter function private.edit_draft_purchase_return_impl(uuid,date,text,text,jsonb) set search_path = '';
alter function private.edit_draft_sales_return_impl(uuid,date,text,text,jsonb) set search_path = '';

-- Index the two import-cost foreign keys flagged by the Production Performance Advisor.
create index if not exists idx_manager_import_mfg_costs_production_cost_entry_id
  on private.manager_import_manufacturing_costs(production_cost_entry_id);
create index if not exists idx_manager_import_mfg_costs_subcontract_job_cost_id
  on private.manager_import_manufacturing_costs(subcontract_job_cost_id);
