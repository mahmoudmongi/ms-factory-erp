-- Cover foreign-key lookups for budget lines and approval/close audit references.
create index if not exists financial_budget_lines_account_idx on public.financial_budget_lines(account_id);
create index if not exists financial_budget_lines_branch_idx on public.financial_budget_lines(branch_id);
create index if not exists financial_budget_lines_cost_center_idx on public.financial_budget_lines(cost_center_id) where cost_center_id is not null;
create index if not exists financial_budget_lines_created_by_idx on public.financial_budget_lines(created_by);
create index if not exists financial_budget_lines_organization_idx on public.financial_budget_lines(organization_id);

create index if not exists financial_budgets_approved_by_idx on public.financial_budgets(approved_by) where approved_by is not null;
create index if not exists financial_budgets_cancelled_by_idx on public.financial_budgets(cancelled_by) where cancelled_by is not null;
create index if not exists financial_budgets_closed_by_idx on public.financial_budgets(closed_by) where closed_by is not null;
create index if not exists financial_budgets_created_by_idx on public.financial_budgets(created_by);
create index if not exists financial_budgets_organization_idx on public.financial_budgets(organization_id);
create index if not exists financial_budgets_superseded_by_idx on public.financial_budgets(superseded_by) where superseded_by is not null;
