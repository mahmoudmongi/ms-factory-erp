-- Permissions that exist in the live project but are not seeded by migrations.
insert into public.permissions(code,description_ar,description_en) values
 ('accounting.view','عرض المحاسبة','Accounting view'),
 ('accounting.manage','إدارة المحاسبة','Accounting manage'),
 ('accounting.journal.create','إنشاء قيد','Create journal'),
 ('accounting.journal.post','ترحيل قيد','Post journal'),
 ('reports.view','عرض التقارير','Reports view'),
 ('inventory.view','عرض المخزون','Inventory view'),
 ('inventory.move','حركة المخزون','Inventory move'),
 ('purchases.view','عرض المشتريات','Purchases view'),
 ('sales.view','عرض المبيعات','Sales view'),
 ('treasury.manage','إدارة الخزينة','Treasury manage'),
 ('quality.view','عرض الجودة','Quality view'),
 ('production.manage','إدارة الإنتاج','Production manage')
on conflict (code) do nothing;

-- Applied before the first migration that references these live-project-only
-- columns/permissions (20261208041000), once their base tables exist.
alter table public.cash_documents add column if not exists wallet_account_id uuid;
alter table public.cash_transfers add column if not exists source_wallet_account_id uuid;
alter table public.cash_transfers add column if not exists destination_wallet_account_id uuid;
alter table public.production_cost_entries add column if not exists production_rework_order_id uuid;
alter table public.production_cost_entries add column if not exists branch_id uuid;
alter table public.subcontract_job_costs add column if not exists production_rework_order_id uuid;
alter table public.subcontract_job_costs add column if not exists branch_id uuid;
