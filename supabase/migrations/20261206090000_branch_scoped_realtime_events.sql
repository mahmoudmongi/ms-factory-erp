-- Branch-scoped Realtime invalidation for active ERP modules.
-- Payloads are consumed only as invalidation hints; the client never forwards row data.
-- Row visibility remains governed by each table's existing SELECT RLS policy.

do $$
begin
  if not exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;
end
$$;

do $$
declare
  v_table text;
  v_tables text[] := array[
    'documents',
    'stock_movements',
    'journals',
    'cash_documents',
    'cash_transfers',
    'sales_deliveries',
    'purchase_receipts',
    'sales_returns',
    'purchase_returns',
    'stock_counts',
    'stock_transfers',
    'production_orders',
    'subcontract_jobs',
    'cash_boxes',
    'warehouses',
    'bank_accounts',
    'treasury_opening_balances',
    'cost_centers',
    'hr_attendance',
    'hr_attendance_penalty_policies',
    'hr_departments',
    'hr_employee_advances',
    'hr_employees',
    'hr_leave_requests',
    'hr_payroll_disbursements',
    'hr_payroll_journals',
    'hr_payroll_periods',
    'hr_positions',
    'hr_shifts',
    'approval_requests'
  ];
begin
  foreach v_table in array v_tables loop
    if to_regclass(format('public.%I', v_table)) is not null
      and not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      )
    then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end
$$;
